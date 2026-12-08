#!/usr/bin/env python3
"""Compare two qgrove runs domain by domain. Writes metrics.json (read by make_charts.py).

Usage: compare.py <old results.jsonl[.zip]> <new results.jsonl[.zip]> <metrics.json> [flows.json]

One record per domain per run: the edge (Worker) breadth measurement, or, where the Worker
refused the address, the local-host fill of the same domain. Duplicate breadth rows (July
measured 3,395 domains twice) are collapsed, so shares here differ by a few tenths of a point
from July's row-weighted summary.md.
"""
import collections, csv, datetime as dt, io, json, os, statistics, sys, zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OK = ("ok", "ok_hrr")
REFUSED = ("cf_fronted", "blocked_other", "dns_fail", "cf_blocked")
COLOS = ["AKL", "NRT", "KIX", "LAX", "ORD", "AMS", "VIE", "MAD"]
hyb = lambda g: bool(g) and ("MLKEM" in g or "Kyber" in g)


def rows_of(path):
    if path.endswith(".zip"):
        z = zipfile.ZipFile(path)
        f = io.TextIOWrapper(z.open("results.jsonl"), encoding="utf-8")
    else:
        f = open(path, encoding="utf-8")
    for line in f:
        yield json.loads(line)


def load(path):
    edge, fill, depth, certs = {}, {}, [], []
    published = collections.Counter()
    for r in rows_of(path):
        p, d = r["pass"], r["domain"]
        if p == "breadth":
            published["rows"] += 1
            if r["status"] in OK and r.get("key_exchange_group"):
                published["tls13"] += 1
                published["hybrid"] += hyb(r["key_exchange_group"])
            old = edge.get(d)
            # prefer the main run, then a successful row
            rank = lambda x: (x.get("run_id", "").startswith("breadth"), x.get("run_id") == "breadth-cron",
                              x["status"] in OK)
            if old is None or rank(r) > rank(old):
                edge[d] = r
        elif p == "breadth-cf-fill":
            fill[d] = r
        elif p == "depth":
            depth.append(r)
        if r.get("cert_signature_algorithm"):
            certs.append(r)
    dom = {}
    for d, r in edge.items():
        vantage, cohort, m = "edge", "edge", r
        if r["status"] in REFUSED:
            f = fill.get(d)
            if f is None:
                vantage, cohort = "none", "unfilled"
            else:
                vantage, m = "local", f
                cohort = f.get("blocked_truth") or "unknown"
        status = m["status"]
        reach = status in OK
        g = m.get("key_exchange_group") if reach else None
        dom[d] = {"status": status, "vantage": vantage, "cohort": cohort, "reach": reach,
                  "ver": m.get("tls_version") if reach else None, "group": g,
                  "hyb": hyb(g) if g else None}
    return {"dom": dom, "depth": depth, "certs": certs, "published": published, "fill": fill}


def share(recs):
    """Headline counts over an iterable of domain records."""
    recs = list(recs)
    reach = [r for r in recs if r["reach"]]
    t13 = [r for r in reach if r["group"]]
    h = sum(r["hyb"] for r in t13)
    return {"n": len(recs), "reach": len(reach), "tls13": len(t13), "hybrid": h}


def status_bucket(r):
    if r["reach"]:
        return "reachable"
    if r["cohort"] == "dns_fail" or r["status"] in ("dns_fail", "dns_error"):
        return "no address (DNS)"
    if r["status"] in ("timeout", "unreachable"):
        return "timeout / unreachable"
    return "connected but no usable answer"


def flows(a, b, keys):
    c = collections.Counter()
    for d in keys:
        c[("h" if a[d]["hyb"] else "c") + ("h" if b[d]["hyb"] else "c")] += 1
    return {k: c[k] for k in ("cc", "ch", "hc", "hh")}


def cert_stats(rows):
    # one certificate per domain
    one = {}
    for r in rows:
        one.setdefault(r["domain"], r)
    rows = list(one.values())

    def days(r):
        try:
            f = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
            return (f(r["cert_not_after"]) - f(r["cert_not_before"])).days
        except Exception:
            return None
    dur = sorted(x for x in (days(r) for r in rows) if x is not None)

    def family(a):
        a = a or ""
        if "ML-DSA" in a or "SLH" in a or "mldsa" in a.lower():
            return "post-quantum"
        if a.startswith("ecdsa"):
            return "ECDSA"
        if "RSA" in a or a.startswith("oid(1.2.840.113549.1.1"):
            return "RSA"
        return "other"

    def key(a):
        a = a or ""
        if "P-256" in a:
            return "ECDSA P-256"
        if "P-384" in a:
            return "ECDSA P-384"
        if a.startswith("rsa"):
            return "RSA"
        return "other"
    return {
        "n": len(rows),
        "sig_family": collections.Counter(family(r["cert_signature_algorithm"]) for r in rows),
        "sig": collections.Counter(r["cert_signature_algorithm"] for r in rows),
        "key": collections.Counter(key(r.get("cert_public_key_algorithm")) for r in rows),
        "issuer": dict(collections.Counter(r.get("cert_issuer_cn") for r in rows).most_common(8)),
        "median_days": statistics.median(dur) if dur else None,
        "p90_days": dur[int(0.9 * len(dur)) - 1] if dur else None,
        "over_100_days": sum(x > 100 for x in dur),
    }


def main():
    A, B = load(sys.argv[1]), load(sys.argv[2])
    a, b = A["dom"], B["dom"]
    with open(os.path.join(ROOT, "domains.csv"), newline="") as f:
        tags = {r["domain"]: r for r in csv.DictReader(f)}
    M = {"runs": {}}

    for name, X in (("jul", A), ("dec", B)):
        x = X["dom"]
        M["runs"][name] = {
            "domains": len(x),
            "published": X["published"],
            "edge": share(r for r in x.values() if r["vantage"] == "edge"),
            "local_cf": share(r for r in x.values() if r["cohort"] == "cf_fronted"),
            "local_other": share(r for r in x.values() if r["cohort"] == "blocked_other"),
            "pooled": share(x.values()),
            "completeness": collections.Counter(status_bucket(r) for r in x.values()),
            "cohort": collections.Counter(r["cohort"] for r in x.values()),
            "tls_version": collections.Counter(r["ver"] for r in x.values() if r["reach"] and r["ver"]),
            "tls_version_edge": collections.Counter(
                r["ver"] for r in x.values() if r["reach"] and r["ver"] and r["vantage"] == "edge"),
            "groups": collections.Counter(r["group"] for r in x.values() if r["group"]),
            "groups_edge": collections.Counter(
                r["group"] for r in x.values() if r["group"] and r["vantage"] == "edge"),
        }

    both = [d for d in a if d in b]
    panel = [d for d in both if a[d]["group"] and b[d]["group"]]
    paths = {}
    for va in ("edge", "local"):
        for vb in ("edge", "local"):
            ks = [d for d in panel if a[d]["vantage"] == va and b[d]["vantage"] == vb]
            paths[f"{va}->{vb}"] = flows(a, b, ks)
    M["matched"] = {
        "domains_in_both": len(both),
        "panel": len(panel),
        "flows": flows(a, b, panel),
        "paths": paths,
        "reach_flows": collections.Counter(
            f"{'up' if a[d]['reach'] else 'down'}->{'up' if b[d]['reach'] else 'down'}" for d in both),
        "lost_to": collections.Counter(status_bucket(b[d]) for d in both if a[d]["reach"] and not b[d]["reach"]),
        "ver_flows": collections.Counter(
            f"{a[d]['ver']} -> {b[d]['ver']}" for d in both if a[d]["reach"] and b[d]["reach"]),
        # hybrid share, within the panel, of the population that left / joined it
        "jul_only": share(a[d] for d in a if a[d]["group"] and not (d in b and b[d]["group"])),
        "dec_only": share(b[d] for d in b if b[d]["group"] and not (d in a and a[d]["group"])),
    }

    def tld(*suffix):
        return lambda d: d.endswith(suffix)

    sector = lambda s: (lambda d: tags[d]["sector"] == s)
    strata = [
        ("All domains", lambda d: True),
        ("General (Tranco)", sector("general")),
        ("Government", sector("government")),
        ("Finance", sector("finance")),
        ("Defence", sector("defence")),
        ("Telecom", sector("telecom")),
        ("Energy", sector("energy")),
        ("Healthcare", sector("healthcare")),
        ("International orgs", sector("intl-org")),
        ("Cloud / CDN", sector("cloud-cdn")),
        ("Certificate authorities", sector("ca")),
        ("NZ critical infrastructure", sector("nz-critical-infra")),
        ("NZ-tagged curated", lambda d: tags[d]["jurisdiction"] == "NZ"),
        (".nz domains", tld(".nz")),
        (".govt.nz domains", tld(".govt.nz")),
        (".au domains", tld(".au")),
    ]
    M["strata"] = []
    for label, pred in strata:
        ks = [d for d in a if d in tags and pred(d)]
        kb = [d for d in b if d in tags and pred(d)]
        p = [d for d in ks if d in b and a[d]["group"] and b[d]["group"]]
        M["strata"].append({
            "label": label,
            "jul": share(a[d] for d in ks),
            "dec": share(b[d] for d in kb),
            "jul_edge": share(a[d] for d in ks if a[d]["vantage"] == "edge"),
            "dec_edge": share(b[d] for d in kb if b[d]["vantage"] == "edge"),
            "panel": len(p),
            "panel_jul_hybrid": sum(a[d]["hyb"] for d in p),
            "panel_dec_hybrid": sum(b[d]["hyb"] for d in p),
            "flows": flows(a, b, p),
        })

    # Depth: per colo, restricted to (domain, colo) pairs measured in both runs
    def bycolo(X):
        m = {}
        for r in X["depth"]:
            if r["status"] in OK and r.get("key_exchange_group") and r.get("colo"):
                m.setdefault((r["domain"], r["colo"]), r["key_exchange_group"])
        return m
    ca, cb = bycolo(A), bycolo(B)
    M["colo"] = []
    for c in sorted({k[1] for k in cb} | set(COLOS)):
        def s(m, keys=None):
            ks = [k for k in (m if keys is None else keys) if k[1] == c]
            return {"n": len(ks), "hybrid": sum(hyb(m[k]) for k in ks)}
        pairs = [k for k in ca if k in cb]
        M["colo"].append({"colo": c, "jul": s(ca), "dec": s(cb), "jul_pair": s(ca, pairs), "dec_pair": s(cb, pairs)})
    M["variance"] = {}
    for name, m in (("jul", ca), ("dec", cb)):
        byd = collections.defaultdict(dict)
        for (d, c), g in m.items():
            byd[d][c] = g
        ge5 = {d: v for d, v in byd.items() if len(v) >= 5}
        M["variance"][name] = {
            "ge5": len(ge5),
            "group_varies": sum(len(set(v.values())) > 1 for v in ge5.values()),
            "flips": sorted(d for d, v in ge5.items() if len({hyb(g) for g in v.values()}) > 1),
        }

    # Certificates, by cohort
    M["certs"] = {}
    edge_cert_pass = lambda r: r["pass"] in ("breadth", "cert-sample", "depth")
    for name, X in (("jul", A), ("dec", B)):
        x = X["dom"]
        M["certs"][name] = {
            "cf": cert_stats(r for r in X["certs"] if r["pass"] == "breadth-cf-fill" and r.get("blocked_truth") == "cf_fronted"),
            "other": cert_stats(r for r in X["certs"] if r["pass"] == "breadth-cf-fill" and r.get("blocked_truth") == "blocked_other"),
            "edge": cert_stats(r for r in X["certs"] if edge_cert_pass(r)),
        }
    # same Cloudflare-fronted domains in both runs
    cf = {n: {r["domain"]: r for r in X["certs"] if r["pass"] == "breadth-cf-fill" and r.get("blocked_truth") == "cf_fronted"}
          for n, X in (("jul", A), ("dec", B))}
    common = [d for d in cf["jul"] if d in cf["dec"]]
    M["certs"]["cf_matched"] = {n: cert_stats(cf[n][d] for d in common) for n in ("jul", "dec")}

    M["rsa_kt"] = {}
    for name, X in (("jul", A), ("dec", B)):
        t = {}
        for r in X["certs"]:
            if r.get("tls12_status") == "ok" and r.get("tls12_kex"):
                t.setdefault(r["domain"], bool(r.get("tls12_rsa_key_transport")))
        M["rsa_kt"][name] = {"n": len(t), "rsa": sum(t.values())}

    json.dump(M, open(sys.argv[3], "w"), indent=1)
    if len(sys.argv) > 4:
        json.dump({k: sorted(d for d in panel if a[d]["vantage"] == v and b[d]["vantage"] == v
                             and a[d]["hyb"] == (k[0] == "h") and b[d]["hyb"] == (k[2] == "h"))
                   for k, v in (("c2h_edge", "edge"), ("h2c_edge", "edge"))}, open(sys.argv[4], "w"))


if __name__ == "__main__":
    main()
