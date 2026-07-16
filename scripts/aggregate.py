#!/usr/bin/env python3
"""qgrove aggregator: merge result JSONL + domain tags into results.csv and summary.md.

Usage:
  aggregate.py --domains domains.csv --results data/*.jsonl --out-dir results/qgrove-YYYY-MM-DD
"""
import argparse, csv, glob, json, os, statistics as stats, collections, datetime as dt

HYBRID = lambda g: g and ("MLKEM" in g or "Kyber" in g)
REACH_OK = {"ok", "ok_hrr"}

def load_domains(path):
    tags = {}
    if path and os.path.exists(path):
        with open(path, newline="") as f:
            for r in csv.DictReader(f):
                tags[r["domain"]] = r
    return tags

def load_results(patterns):
    rows = []
    seen = set()  # dedupe (domain, colo, pass)
    files = []
    for p in patterns:
        files.extend(glob.glob(p))
    for fp in files:
        with open(fp) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                r = json.loads(line)
                key = (r.get("domain"), r.get("colo"), r.get("pass"))
                if key in seen:
                    continue
                seen.add(key)
                rows.append(r)
    return rows

def pct(n, d):
    return f"{100*n/d:.1f}%" if d else "-"

def dist_table(counter, total, top=None):
    items = counter.most_common(top) if hasattr(counter, "most_common") else sorted(counter.items(), key=lambda x: -x[1])
    lines = ["| value | count | share |", "|---|---:|---:|"]
    for k, v in items:
        lines.append(f"| {k} | {v} | {pct(v, total)} |")
    return "\n".join(lines)

def kex_split(rows):
    """Among reachable rows, count classical vs hybrid vs other."""
    c = collections.Counter()
    for r in rows:
        if r.get("status") in REACH_OK and r.get("key_exchange_group"):
            c["hybrid" if HYBRID(r["key_exchange_group"]) else "classical" if r.get("key_exchange_category") == "classical" else r.get("key_exchange_category") or "other"] += 1
    return c

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--domains")
    ap.add_argument("--results", nargs="+", required=True)
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()
    os.makedirs(args.out_dir, exist_ok=True)

    tags = load_domains(args.domains)
    rows = load_results(args.results)
    for r in rows:
        t = tags.get(r.get("domain"), {})
        r["sector"] = t.get("sector", "general")
        r["jurisdiction"] = t.get("jurisdiction", "") or "unknown"
        r["source"] = t.get("source", r.get("source", ""))
        r["sub_sector"] = t.get("sub_sector", "")

    breadth = [r for r in rows if r.get("pass") == "breadth"]
    depth = [r for r in rows if r.get("pass") == "depth"]

    # ---------- results.csv ----------
    cols = ["domain", "sector", "sub_sector", "jurisdiction", "source", "pass", "colo", "colo_country",
            "run_id", "ts", "status", "hrr", "tls_version", "cipher_suite", "key_exchange_group",
            "key_exchange_category", "tls12_status", "tls12_cipher_suite", "tls12_kex",
            "tls12_rsa_key_transport", "cert_signature_algorithm", "cert_public_key_algorithm",
            "cert_key_size", "cert_not_before", "cert_not_after", "cert_issuer_cn", "elapsed_ms"]
    with open(os.path.join(args.out_dir, "results.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow(r)

    L = []
    A = L.append
    today = dt.date.today().isoformat()
    A(f"# qgrove — PQC posture measurement summary\n")
    A(f"_Generated {today}. {len(rows)} result rows ({len(breadth)} breadth, {len(depth)} depth)._\n")

    # ---------- scan completeness ----------
    A("## Scan completeness (breadth)\n")
    st = collections.Counter(r["status"] for r in breadth)
    total_b = len(breadth)
    A(dist_table(st, total_b))
    A("")
    reach = sum(st[s] for s in REACH_OK)
    A(f"\n**Reachable (ok/ok_hrr): {reach}/{total_b} ({pct(reach,total_b)}). "
      f"Cloudflare-fronted & unmeasurable (cf_blocked): {st.get('cf_blocked',0)} ({pct(st.get('cf_blocked',0),total_b)}).**\n")

    # ---------- KEX distribution overall ----------
    A("## Key-exchange group distribution (overall, breadth, reachable)\n")
    kg = collections.Counter(r["key_exchange_group"] for r in breadth if r["status"] in REACH_OK and r.get("key_exchange_group"))
    okn = sum(kg.values())
    A(dist_table(kg, okn))
    ks = kex_split(breadth)
    reachable_total = sum(1 for r in breadth if r["status"] in REACH_OK)
    tls12_only = reachable_total - okn  # reachable but negotiated TLS 1.2 -> cannot do PQC
    A(f"\n**Headline (of TLS-1.3-capable reachable endpoints): hybrid PQC {ks['hybrid']}/{okn} "
      f"({pct(ks['hybrid'],okn)}) vs classical {ks.get('classical',0)}/{okn} ({pct(ks.get('classical',0),okn)}).**")
    A(f"\nDenominator note: {reachable_total} reachable; {okn} negotiated TLS 1.3 (have a key_share group), "
      f"{tls12_only} negotiated TLS 1.2 only ({pct(tls12_only,reachable_total)} of reachable, cannot do PQC). "
      f"Hybrid PQC as a share of ALL reachable = {pct(ks['hybrid'],reachable_total)}.\n")

    # ---------- KEX by sector ----------
    A("## Hybrid-PQC adoption by sector (breadth, reachable)\n")
    A("| sector | reachable | hybrid | share |\n|---|---:|---:|---:|")
    bysec = collections.defaultdict(list)
    for r in breadth:
        if r["status"] in REACH_OK and r.get("key_exchange_group"):
            bysec[r["sector"]].append(r)
    for sec, rs in sorted(bysec.items(), key=lambda x: -len(x[1])):
        h = sum(1 for r in rs if HYBRID(r["key_exchange_group"]))
        A(f"| {sec} | {len(rs)} | {h} | {pct(h,len(rs))} |")
    A("")

    # ---------- KEX by jurisdiction (top 20) ----------
    A("## Hybrid-PQC adoption by jurisdiction (breadth, reachable; top 20 by n)\n")
    A("| jurisdiction | reachable | hybrid | share |\n|---|---:|---:|---:|")
    byj = collections.defaultdict(list)
    for r in breadth:
        if r["status"] in REACH_OK and r.get("key_exchange_group"):
            byj[r["jurisdiction"]].append(r)
    for j, rs in sorted(byj.items(), key=lambda x: -len(x[1]))[:20]:
        h = sum(1 for r in rs if HYBRID(r["key_exchange_group"]))
        A(f"| {j} | {len(rs)} | {h} | {pct(h,len(rs))} |")
    A("")

    # ---------- KEX by edge region (depth) ----------
    if depth:
        A("## Key-exchange by edge colo (depth)\n")
        A("| colo | country | reachable | hybrid | share |\n|---|---|---:|---:|---:|")
        byc = collections.defaultdict(list)
        for r in depth:
            if r["status"] in REACH_OK and r.get("key_exchange_group"):
                byc[(r.get("colo"), r.get("colo_country"))].append(r)
        for (colo, cc), rs in sorted(byc.items(), key=lambda x: -len(x[1])):
            h = sum(1 for r in rs if HYBRID(r["key_exchange_group"]))
            A(f"| {colo} | {cc} | {len(rs)} | {h} | {pct(h,len(rs))} |")
        A("")

        # ---------- variance analysis (headline novel result) ----------
        A("## Cross-vantage variance (depth) — the headline result\n")
        byd = collections.defaultdict(dict)
        for r in depth:
            if r["status"] in REACH_OK and r.get("key_exchange_group") and r.get("colo"):
                byd[r["domain"]].setdefault(r["colo"], r["key_exchange_group"])
        ge5 = {d: m for d, m in byd.items() if len(m) >= 5}
        varying = {d: m for d, m in ge5.items() if len(set(m.values())) > 1}
        # variance specifically classical<->hybrid (the HNDL-relevant flip)
        flip = {d: m for d, m in ge5.items() if len({HYBRID(v) for v in m.values()}) > 1}
        A(f"- Depth-subsample domains reachable from **>=5 distinct colos**: **{len(ge5)}**")
        A(f"- ...that returned a **different key_exchange group** depending on vantage: **{len(varying)}** ({pct(len(varying),len(ge5))})")
        A(f"- ...that **flipped between classical and hybrid PQC** across vantages (HNDL-relevant): **{len(flip)}** ({pct(len(flip),len(ge5))})\n")
        if flip:
            A("Examples (domain -> {colo: group}):\n")
            for d, m in list(flip.items())[:15]:
                A(f"- `{d}` -> {json.dumps(m)}")
            A("")

    # ---------- TLS version distribution ----------
    A("## Negotiated TLS version (breadth, reachable)\n")
    tv = collections.Counter(r["tls_version"] for r in breadth if r["status"] in REACH_OK and r.get("tls_version"))
    A(dist_table(tv, sum(tv.values())))
    A("")

    # ---------- cert signature algorithm ----------
    certrows = [r for r in rows if r.get("cert_signature_algorithm")]
    A("## Certificate signature algorithm (cert probe sample)\n")
    csa = collections.Counter(r["cert_signature_algorithm"] for r in certrows)
    A(dist_table(csa, len(certrows)))
    pqc_certs = sum(1 for r in certrows if "ML-DSA" in (r["cert_signature_algorithm"] or "") or "SLH" in (r["cert_signature_algorithm"] or ""))
    A(f"\n**PQC certificate signatures: {pqc_certs}/{len(certrows)} ({pct(pqc_certs,len(certrows))}).**\n")

    # ---------- cert public key algorithm + key size ----------
    A("## Certificate public-key algorithm (cert probe sample)\n")
    cpk = collections.Counter(r["cert_public_key_algorithm"] for r in certrows if r.get("cert_public_key_algorithm"))
    A(dist_table(cpk, len(certrows)))
    A("")

    # ---------- cert validity period ----------
    def days(r):
        try:
            nb = dt.datetime.fromisoformat(r["cert_not_before"].replace("Z", "+00:00"))
            na = dt.datetime.fromisoformat(r["cert_not_after"].replace("Z", "+00:00"))
            return (na - nb).days, na
        except Exception:
            return None, None
    vals = [(d, na) for d, na in (days(r) for r in certrows if r.get("cert_not_after")) if d is not None]
    if vals:
        durs = [d for d, _ in vals]
        A("## Certificate validity period (cert probe sample)\n")
        A(f"- n = {len(durs)}; median = **{int(stats.median(durs))} days**; "
          f"p90 = **{int(sorted(durs)[int(0.9*len(durs))-1])} days**; max = {max(durs)} days")
        beyond2030 = sum(1 for _, na in vals if na and na.year >= 2030)
        beyond2035 = sum(1 for _, na in vals if na and na.year >= 2035)
        A(f"- currently-valid certs expiring **>= 2030: {beyond2030}** ({pct(beyond2030,len(vals))}); "
          f"**>= 2035: {beyond2035}** ({pct(beyond2035,len(vals))})\n")

    # ---------- RSA key transport (no PFS) ----------
    t12 = [r for r in rows if r.get("tls12_status") == "ok" and r.get("tls12_kex")]
    if t12:
        norsa = sum(1 for r in t12 if r.get("tls12_rsa_key_transport"))
        A("## TLS 1.2 forward secrecy (cert probe sample)\n")
        A(f"- TLS 1.2 negotiated on {len(t12)} probes; **RSA key transport (NO forward secrecy): {norsa} ({pct(norsa,len(t12))})** — full HNDL exposure.\n")

    with open(os.path.join(args.out_dir, "summary.md"), "w") as f:
        f.write("\n".join(L) + "\n")
    print(f"wrote {args.out_dir}/results.csv ({len(rows)} rows) and summary.md")
    print(f"breadth reachable hybrid share: {ks['hybrid']}/{okn} = {pct(ks['hybrid'],okn)}")

if __name__ == "__main__":
    main()
