#!/usr/bin/env python3
"""Assemble the final tagged domains.csv from all sources, dedup, and select the depth
subsample (stratified, fixed seed). Emits qgrove/domains.csv.

Sources & precedence (curated tags win over Tranco popularity backbone):
  1. curated strata (targets/strata/*.csv)         sector-tagged
  2. CISA dotgov registry (US federal/state/local)  government/US
  3. NZ critical-infrastructure list (repo)          sector-tagged/NZ
  4. Tranco XN2NN top 100k                           general population backbone
"""
import csv, os, random

ROOT = os.path.join(os.path.dirname(__file__), "..")
SEED = 42
DEPTH_TARGET = 4000

def norm(d):
    d = (d or "").strip().lower()
    for pre in ("https://", "http://"):
        if d.startswith(pre): d = d[len(pre):]
    d = d.split("/")[0].split(":")[0].strip()
    return d

def main():
    rng = random.Random(SEED)
    # domain -> dict(sector, sub_sector, jurisdiction, source)
    reg = {}
    def add(domain, sector, sub, jur, source):
        domain = norm(domain)
        if not domain or "." not in domain: return
        if domain in reg: return  # first (higher-precedence) source wins
        reg[domain] = {"domain": domain, "sector": sector, "sub_sector": sub or "",
                       "jurisdiction": jur or "", "source": source}

    # 1. curated strata
    strata_dir = os.path.join(ROOT, "targets", "strata")
    for fn in sorted(os.listdir(strata_dir)):
        if not fn.endswith(".csv"): continue
        with open(os.path.join(strata_dir, fn), newline="") as f:
            for r in csv.DictReader(f):
                add(r.get("domain"), r.get("sector", ""), r.get("sub_sector", ""),
                    r.get("jurisdiction", ""), r.get("source", "curated"))
    n_strata = len(reg)

    # 2. CISA dotgov (US government)
    dotgov = os.path.join(ROOT, "targets", "raw", "dotgov-current-full.csv")
    if os.path.exists(dotgov):
        with open(dotgov, newline="") as f:
            for r in csv.DictReader(f):
                add(r.get("Domain name"), "government", (r.get("Domain type", "") or "").lower().replace(" ", "-"),
                    "US", "cisa-dotgov")
    n_dotgov = len(reg) - n_strata

    # 3. NZ critical infrastructure (existing repo list)
    nz = os.path.join(ROOT, "..", "targets", "nz", "critical-infrastructure.csv")
    if os.path.exists(nz):
        with open(nz, newline="") as f:
            for r in csv.DictReader(f):
                add(r.get("domain"), "nz-critical-infra", r.get("sub_sector", "") or r.get("sector", ""),
                    "NZ", "nzism-audit")
    n_nz = len(reg) - n_strata - n_dotgov

    # 4. Tranco backbone
    tranco = os.path.join(ROOT, "targets", "raw", "tranco-XN2NN-100k.csv")
    with open(tranco) as f:
        for line in f:
            _, dom = line.strip().split(",", 1)
            add(dom, "general", "", "", "tranco-XN2NN")
    n_tranco = len(reg) - n_strata - n_dotgov - n_nz

    domains = list(reg.values())

    # ---- depth subsample selection (stratified, seeded) ----
    # All small SECTOR strata go in (the sectors we care about for variance); dotgov and Tranco
    # are large populations we sample from proportionally to fill up to DEPTH_TARGET.
    BIG = {"cisa-dotgov", "tranco-XN2NN"}
    sector_strata = [d for d in domains if d["source"] not in BIG]  # ~1.4k curated + NZ
    dotgov_only = [d for d in domains if d["source"] == "cisa-dotgov"]
    tranco_only = [d for d in domains if d["source"] == "tranco-XN2NN"]
    sub = set(d["domain"] for d in sector_strata)
    rng.shuffle(dotgov_only)
    for d in dotgov_only[:300]:      # a US-gov sample (not all 16k)
        sub.add(d["domain"])
    rng.shuffle(tranco_only)
    for d in tranco_only:            # fill remainder from the popularity backbone
        if len(sub) >= DEPTH_TARGET: break
        sub.add(d["domain"])
    for d in domains:
        d["in_depth_subsample"] = "true" if d["domain"] in sub else "false"

    # ---- emit ----
    out = os.path.join(ROOT, "domains.csv")
    cols = ["domain", "sector", "sub_sector", "jurisdiction", "source", "in_depth_subsample"]
    with open(out, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        w.writerows(domains)

    print(f"domains.csv: {len(domains)} unique domains")
    print(f"  curated strata: {n_strata}  dotgov: {n_dotgov}  nz: {n_nz}  tranco(net-new): {n_tranco}")
    print(f"  depth subsample: {sum(1 for d in domains if d['in_depth_subsample']=='true')} (seed={SEED})")
    import collections
    print("  by sector:", dict(collections.Counter(d["sector"] for d in domains).most_common()))

if __name__ == "__main__":
    main()
