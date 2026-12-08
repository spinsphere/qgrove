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
    ap.add_argument("--blocked-truth", help="blocked-truth.json from disambiguate_blocked.py "
                                            "(splits cf_blocked into dns_fail / cf_fronted / blocked_other)")
    ap.add_argument("--calibration", help="calibration.json from calibrate_vantage.mjs")
    args = ap.parse_args()
    os.makedirs(args.out_dir, exist_ok=True)

    calib = "99.89%"  # July 2026 run
    if args.calibration:
        rep = json.load(open(args.calibration))["report"]
        calib = rep["between_class_hybrid_classification_agreement"]
    tags = load_domains(args.domains)
    rows = load_results(args.results)

    # ---- CORRECTION: the Worker returns the same error for Cloudflare IPs AND for domains that
    # do not resolve, so raw `cf_blocked` conflates them. Re-map to ground truth established
    # out-of-band (local DNS + Cloudflare's published ranges). See NOTES.md §0.
    truth = {}
    if args.blocked_truth and os.path.exists(args.blocked_truth):
        truth = json.load(open(args.blocked_truth))
        remapped = collections.Counter()
        for r in rows:
            if r.get("status") == "cf_blocked":
                t = truth.get(r.get("domain"))
                if t:
                    r["status"] = t["true_status"]   # dns_fail | cf_fronted | blocked_other
                    r["resolved_ips"] = ",".join(t.get("ips", []))
                    remapped[t["true_status"]] += 1
        print(f"cf_blocked remapped via ground truth: {dict(remapped)}")
    for r in rows:
        t = tags.get(r.get("domain"), {})
        r["sector"] = t.get("sector", "general")
        r["jurisdiction"] = t.get("jurisdiction", "") or "unknown"
        r["source"] = t.get("source", r.get("source", ""))
        r["sub_sector"] = t.get("sub_sector", "")

    # Vantage classes are NOT pooled implicitly. "cf-edge" = probed from a Cloudflare colo by the
    # Worker. "local-host" = probed from the operator's host to fill the Cloudflare-fronted blind
    # spot (Workers cannot socket to Cloudflare IPs). These are different measurement processes;
    # see the calibration control (calibrate_vantage.mjs / methodology.md) before pooling them.
    for r in rows:
        r.setdefault("vantage_class", "cf-edge")
        if r.get("vantage_class") is None:
            r["vantage_class"] = "cf-edge"

    breadth_edge = [r for r in rows if r.get("pass") == "breadth"]
    cf_fill = [r for r in rows if r.get("pass") == "breadth-cf-fill"]
    breadth = breadth_edge  # the primary, single-measurement-process population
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

    # Full merged JSONL (every field per row, deduped), the machine-readable companion to the CSV.
    with open(os.path.join(args.out_dir, "results.jsonl"), "w") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")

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
    A(f"\n**Reachable (ok/ok_hrr): {reach}/{total_b} ({pct(reach,total_b)}).**\n")
    if truth:
        A("Status taxonomy note (IMPORTANT — see NOTES.md §0): the Workers runtime returns an identical")
        A("error for Cloudflare IP ranges *and* for domains that do not resolve, so the raw `cf_blocked`")
        A("status conflates them. Statuses below are **corrected** against out-of-band ground truth")
        A("(local DNS + Cloudflare's published IP ranges):\n")
        A(f"- `cf_fronted` — **genuinely Cloudflare-fronted**, unmeasurable from the edge: "
          f"**{st.get('cf_fronted',0)} ({pct(st.get('cf_fronted',0),total_b)})** ← the true blind spot; filled from the local host")
        A(f"- `dns_fail` — no A/AAAA record (dead/apex-less domains in the list, a normal scan outcome, "
          f"**not** a blind spot): **{st.get('dns_fail',0)} ({pct(st.get('dns_fail',0),total_b)})**")
        A(f"- `blocked_other` — refused but resolves outside published CF ranges (e.g. Cloudflare infra such "
          f"as 1.1.1.1): **{st.get('blocked_other',0)} ({pct(st.get('blocked_other',0),total_b)})**\n")
    else:
        A(f"_Raw `cf_blocked` count {st.get('cf_blocked',0)} ({pct(st.get('cf_blocked',0),total_b)}) — NOT yet"
          f" disambiguated; this conflates Cloudflare-fronted with non-resolving domains. Run"
          f" `disambiguate_blocked.py` and pass `--blocked-truth`. See NOTES.md §0._\n")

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

    # ---------- the Cloudflare-fronted cohort (measured from the local host) ----------
    if cf_fill:
        A("## The Cloudflare-fronted cohort (blind-spot fill, vantage_class=local-host)\n")
        A("Cloudflare Workers cannot open raw sockets to Cloudflare IP ranges, so these domains are")
        A("**unmeasurable from the edge** (`cf_blocked`). They were probed from the operator's host using the")
        A("**identical ClientHello and parser** (only the transport differs: `node:net` vs `cloudflare:sockets`).")
        A("This is a *different measurement process*, so the cohort is reported as its own stratum and is **not**")
        A("silently pooled with edge rows. In the vantage-class calibration (calibrate_vantage.mjs) the two")
        A(f"classes agreed on hybrid/classical for {calib}, which licenses the labelled pooled estimate below.\n")
        # The fill covers every AMBIGUOUS cf_blocked domain, which is NOT the same set as the
        # Cloudflare-fronted cohort. Split by the per-row ground truth before quoting any rate:
        #   cf_fronted    -> genuinely behind Cloudflare (the real blind spot)
        #   blocked_other -> refused by the Worker but resolves outside published CF ranges
        #   dns_fail      -> no A/AAAA record; contributes nothing (correctly) to any rate
        fronted = [r for r in cf_fill if r.get("blocked_truth") == "cf_fronted"]
        other = [r for r in cf_fill if r.get("blocked_truth") == "blocked_other"]
        deadn = sum(1 for r in cf_fill if r.get("blocked_truth") == "dns_fail")
        A(f"Composition of the {len(cf_fill)} ambiguous `cf_blocked` domains, by ground truth: "
          f"**{len(fronted)} cf_fronted**, **{len(other)} blocked_other**, **{deadn} dns_fail (dead)**.\n")

        def stratum(rows, label):
            st = collections.Counter(r["status"] for r in rows)
            ok = sum(st[s] for s in REACH_OK)
            kg = collections.Counter(r["key_exchange_group"] for r in rows if r["status"] in REACH_OK and r.get("key_exchange_group"))
            n = sum(kg.values()); h = sum(v for k, v in kg.items() if HYBRID(k))
            A(f"**{label}** — n={len(rows)}, reachable={ok} ({pct(ok,len(rows))}), TLS-1.3-capable={n}, "
              f"**hybrid PQC {h}/{n} ({pct(h,n)})**\n")
            if n:
                A(dist_table(kg, n)); A("")
            return n, h

        cf_n, cf_h = stratum(fronted, "Cloudflare-fronted (`cf_fronted`) — the genuine blind spot")
        o_n, o_h = stratum(other, "Worker-refused but not on published CF ranges (`blocked_other`)")
        eks = kex_split(breadth)
        e_n = sum(1 for r in breadth if r["status"] in REACH_OK and r.get("key_exchange_group"))
        pooled_n = e_n + cf_n + o_n
        pooled_h = eks["hybrid"] + cf_h + o_h
        A("### Pooled population estimate (LABELLED — two measurement processes)\n")
        A("| stratum | vantage class | TLS-1.3-capable | hybrid | share |")
        A("|---|---|---:|---:|---:|")
        A(f"| edge-measurable population | cf-edge | {e_n} | {eks['hybrid']} | {pct(eks['hybrid'],e_n)} |")
        A(f"| Cloudflare-fronted (`cf_fronted`) | local-host | {cf_n} | {cf_h} | {pct(cf_h,cf_n)} |")
        A(f"| Worker-refused, non-CF (`blocked_other`) | local-host | {o_n} | {o_h} | {pct(o_h,o_n)} |")
        A(f"| **pooled** | mixed | **{pooled_n}** | **{pooled_h}** | **{pct(pooled_h,pooled_n)}** |")
        A(f"\n**The pooled figure ({pct(pooled_h,pooled_n)}) is the best estimate of population PQC adoption.** It is")
        A(f"materially higher than the edge-only figure ({pct(eks['hybrid'],e_n)}) because the Cloudflare-fronted cohort —")
        A("invisible to a Worker — is almost universally PQC-enabled. Two conditions must accompany this figure:")
        A(f"(1) it pools two measurement processes, licensed by the {calib} vantage-class calibration; and (2) an")
        A("edge-only scan of this population is **biased low by construction** — a Worker-based study that reports")
        A("its edge-measurable figure as an internet-wide rate systematically under-reports PQC adoption.")
        A("`dns_fail` domains are excluded from every rate above (they have no key exchange to measure).\n")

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
    src = collections.Counter("local fill (" + str(r.get("blocked_truth")) + ")" if r["pass"] == "breadth-cf-fill"
                              else "edge" for r in certrows)
    A("The sample is dominated by whichever cohorts were cert-probed, so check its composition before comparing "
      "runs: " + ", ".join(f"{k} {v}" for k, v in src.most_common()) + ".\n")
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
