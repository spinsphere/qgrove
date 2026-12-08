#!/usr/bin/env python3
"""Draw the July-vs-December infographics (SVG + PNG) from compare.py's metrics.json.

Usage: make_charts.py <metrics.json> <out-dir>      (needs matplotlib)
"""
import json, os, sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Patch

INK, MUTE, GRID = "#191919", "#666666", "#e6e6e6"
JUL, DEC = "#84b9f3", "#1b64be"                       # one hue, light -> dark = earlier -> later
BLUE, ORANGE, AQUA = "#257de0", "#f47230", "#00b894"  # categorical slots 1-3

plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 11, "text.color": INK,
                     "axes.edgecolor": "#bbbbbb", "axes.labelcolor": MUTE, "xtick.color": MUTE,
                     "ytick.color": INK, "svg.fonttype": "path", "svg.hashsalt": "qgrove"})

M = json.load(open(sys.argv[1]))
OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)
J, D = M["runs"]["jul"], M["runs"]["dec"]
EXTRA = os.path.dirname(os.path.abspath(sys.argv[1]))
R = json.load(open(os.path.join(EXTRA, "recheck.json")))
P = json.load(open(os.path.join(EXTRA, "providers.json")))
pct = lambda n, d: 100 * n / d if d else float("nan")
hs = lambda s: pct(s["hybrid"], s["tls13"])


def figure(w, h, title, subtitle, note, ncols=1, left=0.27, right=0.96, top=None, bottom=None, **kw):
    fig, axes = plt.subplots(1, ncols, figsize=(w, h), squeeze=False, **kw)
    fig.subplots_adjust(left=left, right=right, top=top or 1 - 1.35 / h, bottom=bottom or 0.95 / h, wspace=0.12)
    fig.text(0.02, 1 - 0.18 / h, title, fontsize=15, fontweight="bold", va="top")
    fig.text(0.02, 1 - 0.55 / h, subtitle, fontsize=10.5, color=MUTE, va="top")
    fig.text(0.02, 0.12 / h, note, fontsize=8.8, color=MUTE, va="bottom", linespacing=1.4)
    return fig, axes[0]


def clean(ax, grid="x"):
    for s in ("top", "right", "left"):
        ax.spines[s].set_visible(False)
    ax.tick_params(length=0)
    ax.set_axisbelow(True)
    ax.grid(axis=grid, color=GRID, lw=1)


def save(fig, name):
    fig.savefig(f"{OUT}/{name}.svg", metadata={"Date": None, "Creator": "qgrove"})
    fig.savefig(f"{OUT}/{name}.png", dpi=170)
    plt.close(fig)


def legend(fig, handles, h, x=0.02):
    fig.legend(handles=handles, loc="upper left", bbox_to_anchor=(x, 1 - 0.82 / h), ncols=len(handles),
               frameon=False, fontsize=10, handlelength=1.2, borderaxespad=0)


RUNS_LEGEND = [Patch(color=JUL, label="July 2026"), Patch(color=DEC, label="December 2026")]


# 1 -- headline hybrid share
def headline():
    f = M["matched"]
    def panel(keys):
        n = sum(sum(f["paths"][k].values()) for k in keys)
        tot = {c: sum(f["paths"][k][c] for k in keys) for c in ("cc", "ch", "hc", "hh")}
        return pct(tot["hc"] + tot["hh"], n), pct(tot["ch"] + tot["hh"], n), n
    allp = panel(list(f["paths"]))
    edge = panel(["edge->edge"])
    items = [
        ("Pooled population\n(Worker + local fill)", hs(J["pooled"]), hs(D["pooled"])),
        (f"Same domains, both runs\n(n = {allp[2]:,})", allp[0], allp[1]),
        ("Edge-measurable only\n(not behind Cloudflare)", hs(J["edge"]), hs(D["edge"])),
        (f"Same domains, edge both times\n(n = {edge[2]:,})", edge[0], edge[1]),
    ]
    h = 5.6
    fig, (ax,) = figure(9.5, h, "Hybrid post-quantum key exchange, July vs December 2026",
                        "Share of TLS 1.3 endpoints that selected a hybrid ML-KEM group",
                        "Same 116,589-domain list, same ClientHello, one row per domain. \"Edge-measurable\" leaves out domains the\n"
                        "Cloudflare Worker cannot reach (mostly Cloudflare-fronted), so it is far below the pooled figure.",
                        left=0.31, right=0.88, bottom=1.0 / h)
    for i, (_, a, b) in enumerate(items):
        for off, v, c, bold in ((-0.19, a, JUL, False), (0.19, b, DEC, True)):
            ax.barh(i + off, v, 0.34, color=c)
            ax.text(v + 1, i + off, f"{v:.1f}%", va="center", fontsize=10, fontweight="bold" if bold else "normal")
        ax.text(84, i, f"{b - a:+.1f} pts", va="center", ha="left", fontsize=11, color=INK, fontweight="bold",
                clip_on=False)
    ax.set_yticks(range(len(items)), [x[0] for x in items])
    ax.invert_yaxis()
    ax.set_xlim(0, 82)
    ax.xaxis.set_major_formatter(lambda v, _: f"{v:.0f}%")
    clean(ax)
    legend(fig, RUNS_LEGEND, h)
    save(fig, "01-hybrid-share")


# 2 -- TLS version / key exchange mix of everything reachable
def tls_mix():
    h = 4.9
    fig, (ax,) = figure(9.5, h, "What a reachable HTTPS endpoint negotiates",
                        "All reachable domains, split by TLS version and key exchange",
                        "TLS 1.2 and older cannot negotiate hybrid post-quantum key exchange at all.\n"
                        "Percentages are of reachable domains, so hybrid here is lower than the share of TLS 1.3 endpoints.",
                        left=0.2, bottom=0.95 / h)
    rows = []
    for pop, key, ver in (("Pooled", "pooled", "tls_version"), ("Edge only", "edge", "tls_version_edge")):
        for label, R in (("Jul", J), ("Dec", D)):
            s = R[key]
            old = sum(v for k, v in R[ver].items() if k != "TLS 1.3")
            rows.append((f"{pop} · {label}", [s["hybrid"], s["tls13"] - s["hybrid"], old], sum(R[ver].values())))
    ys = [0, 0.8, 2.0, 2.8]
    for y, (_, vals, n) in zip(ys, rows):
        x = 0
        for v, c, tc in zip(vals, (BLUE, ORANGE, AQUA), ("white", INK, INK)):
            w = pct(v, n)
            ax.barh(y, w, 0.62, left=x, color=c, edgecolor="white", linewidth=1.5)
            if w > 7:
                ax.text(x + w / 2, y, f"{w:.1f}%", ha="center", va="center", fontsize=10, color=tc)
            x += w
    ax.set_yticks(ys, [r[0] for r in rows])
    ax.invert_yaxis()
    ax.set_xlim(0, 100)
    ax.xaxis.set_major_formatter(lambda v, _: f"{v:.0f}%")
    clean(ax)
    ax.grid(False)
    legend(fig, [Patch(color=BLUE, label="TLS 1.3, hybrid PQC"), Patch(color=ORANGE, label="TLS 1.3, classical"),
                 Patch(color=AQUA, label="TLS 1.2 or older")], h)
    save(fig, "02-tls-versions")


def dumbbell(ax, ys, a, b):
    for y, x0, x1 in zip(ys, a, b):
        ax.plot([x0, x1], [y, y], color="#bbbbbb", lw=2, zorder=2)
    ax.scatter(a, ys, s=80, color=JUL, zorder=3, edgecolor="white", linewidth=1.5)
    ax.scatter(b, ys, s=80, color=DEC, zorder=4, edgecolor="white", linewidth=1.5)


# 3 -- strata
def strata():
    S = [s for s in M["strata"] if s["jul"]["tls13"] >= 20]
    h = 2.4 + 0.46 * len(S)
    fig, axes = figure(12.5, h, "Hybrid post-quantum share by sector and stratum",
                       "Share of TLS 1.3 endpoints; the figure at the right of each panel is the change in percentage points",
                       "n = TLS 1.3 domains in December. Strata under about 100 domains move several points when a handful of sites change;\n"
                       "treat their differences as indicative. Sector tags are the July tags; NZ strata overlap each other.",
                       ncols=2, left=0.22, right=0.95, sharey=True)
    ys = range(len(S))
    for ax, (title, ka, kb) in zip(axes, (("Pooled (Worker + local fill)", "jul", "dec"),
                                          ("Edge-measurable only", "jul_edge", "dec_edge"))):
        a, b = [hs(s[ka]) for s in S], [hs(s[kb]) for s in S]
        dumbbell(ax, list(ys), a, b)
        for y, x0, x1 in zip(ys, a, b):
            ax.text(115, y, f"{x1 - x0:+.1f}", va="center", ha="right", fontsize=10, fontweight="bold")
            ax.text(max(x0, x1) + 2.2, y, f"{x1:.0f}%", va="center", fontsize=9.5, color=MUTE)
        ax.set_title(title, fontsize=11.5, loc="left", pad=8)
        ax.set_xlim(0, 116)
        ax.set_xticks([0, 20, 40, 60, 80])
        ax.xaxis.set_major_formatter(lambda v, _: f"{v:.0f}%")
        clean(ax)
        ax.grid(axis="y", color="#f2f2f2", lw=1)
    axes[0].set_yticks(list(ys), [f"{s['label']}  (n={s['dec']['tls13']:,})" for s in S])
    axes[0].set_ylim(len(S) - 0.5, -0.5)
    legend(fig, RUNS_LEGEND, h)
    save(fig, "03-strata")


# 4 -- per colo
def colos():
    C = [c for c in M["colo"] if c["jul_pair"]["n"] >= 1000]
    order = ["AKL", "NRT", "KIX", "LAX", "ORD", "AMS", "VIE", "MAD"]
    C.sort(key=lambda c: order.index(c["colo"]) if c["colo"] in order else 99)
    city = {"AKL": "Auckland", "NRT": "Tokyo", "KIX": "Osaka", "LAX": "Los Angeles", "ORD": "Chicago",
            "AMS": "Amsterdam", "VIE": "Vienna", "MAD": "Madrid"}
    a = [pct(c["jul_pair"]["hybrid"], c["jul_pair"]["n"]) for c in C]
    b = [pct(c["dec_pair"]["hybrid"], c["dec_pair"]["n"]) for c in C]
    h = 2.5 + 0.42 * len(C)
    fig, (ax,) = figure(9.5, h, "Same answer from every vantage point",
                        "Hybrid share by Cloudflare location, on domain and location pairs measured in both runs",
                        "4,000-domain depth sample, edge-measurable domains only. The sample leans toward curated sectors,\n"
                        "so its level differs from the full-population figure. The comparison across locations is the point.",
                        left=0.28, right=0.94)
    ys = list(range(len(C)))
    dumbbell(ax, ys, a, b)
    for y, x0, x1 in zip(ys, a, b):
        ax.text(min(x0, x1) - 0.8, y, f"{x0:.1f}%", ha="right", va="center", fontsize=10, color=MUTE)
        ax.text(max(x0, x1) + 0.8, y, f"{x1:.1f}%", ha="left", va="center", fontsize=10, fontweight="bold")
    ax.set_yticks(ys, [f"{city.get(c['colo'], c['colo'])} ({c['colo']}, n={c['dec_pair']['n']:,})" for c in C])
    ax.invert_yaxis()
    ax.set_xlim(min(a + b) - 7, max(a + b) + 7)
    ax.xaxis.set_major_formatter(lambda v, _: f"{v:.0f}%")
    clean(ax)
    legend(fig, RUNS_LEGEND, h)
    save(fig, "04-vantage")


# 5 -- certificates
def certs():
    C = M["certs"]
    rows = [("Cloudflare-fronted, same domains · Jul", C["cf_matched"]["jul"]),
            ("Cloudflare-fronted, same domains · Dec", C["cf_matched"]["dec"]),
            ("Edge sample · Dec", C["dec"]["edge"])]
    h = 4.7
    fig, (ax,) = figure(10, h, "Certificates are still entirely classical",
                        "Public-key type of the leaf certificate",
                        f"No post-quantum certificate was seen in either run. The edge sample is the depth subsample plus a random 10% of the list.\n"
                        f"July's edge sample was only {C["jul"]["edge"]["n"]} certificates, too small to compare, so it is not drawn. ",
                        left=0.34, bottom=1.0 / h)
    ys = [0, 0.8, 2.0]
    for y, (label, s) in zip(ys, rows):
        x = 0
        k = s["key"]
        vals = [k.get("ECDSA P-256", 0) + k.get("ECDSA P-384", 0), k.get("RSA", 0), k.get("other", 0)]
        for v, c, tc in zip(vals, (BLUE, ORANGE, AQUA), ("white", INK, INK)):
            w = pct(v, s["n"])
            ax.barh(y, w, 0.62, left=x, color=c, edgecolor="white", linewidth=1.5)
            if w > 7:
                ax.text(x + w / 2, y, f"{w:.1f}%", ha="center", va="center", fontsize=10, color=tc)
            x += w
    ax.set_yticks(ys, [f"{l}\n(n = {s['n']:,})" for l, s in rows])
    ax.invert_yaxis()
    ax.set_xlim(0, 100)
    ax.xaxis.set_major_formatter(lambda v, _: f"{v:.0f}%")
    clean(ax)
    ax.grid(False)
    handles = [Patch(color=BLUE, label="Elliptic curve (ECDSA)"), Patch(color=ORANGE, label="RSA")]
    if any(s["key"].get("other") for _, s in rows):
        handles.append(Patch(color=AQUA, label="Other"))
    handles.append(Patch(facecolor="white", edgecolor=MUTE, label="Post-quantum: none"))
    legend(fig, handles, h)
    save(fig, "05-certificates")


# 6 -- matched-pair flows
def flows():
    P = M["matched"]["paths"]
    F = M["matched"]["flows"]
    rows = [("All matched domains", F), ("Worker-measurable both times", P["edge->edge"]),
            ("Local fill both times", P["local->local"]), ("Worker then local fill\n(e.g. moved behind Cloudflare)", P["edge->local"]),
            ("Local fill then Worker\n(e.g. left Cloudflare)", P["local->edge"])]
    h = 5.6
    fig, (ax,) = figure(10.5, h, "Who switched: domains measured in both runs",
                        "Number of domains that changed key exchange between July and December",
                        f"Matched panel: {M['matched']['panel']:,} domains with a TLS 1.3 answer in both runs. "
                        f"{F['hh']:,} stayed hybrid and {F['cc']:,} stayed classical.\n"
                        f"Control: {R['c2h_edge']['verdict'].get('consistently December answer', 0)} of {R['c2h_edge']['sampled']} sampled upgrades and "
                        f"{R['h2c_edge']['verdict'].get('consistently December answer', 0)} of {R['h2c_edge']['sampled']} reversals gave the same answer on five further probes.",
                        left=0.29, right=0.95, bottom=1.0 / h)
    top = max(max(r["ch"], r["hc"]) for _, r in rows)
    for i, (_, r) in enumerate(rows):
        ax.barh(i, r["ch"], 0.55, color=BLUE)
        ax.barh(i, -r["hc"], 0.55, color=ORANGE)
        ax.text(r["ch"] + top * 0.015, i, f"{r['ch']:,}", va="center", fontsize=10.5, fontweight="bold")
        ax.text(-r["hc"] - top * 0.015, i, f"{r['hc']:,}", va="center", ha="right", fontsize=10.5)
    ax.axvline(0, color=MUTE, lw=1)
    ax.set_yticks(range(len(rows)), [r[0] for r in rows])
    ax.invert_yaxis()
    left = max(r["hc"] for _, r in rows)
    ax.set_xlim(-left - top * 0.16, top * 1.14)
    ax.xaxis.set_major_formatter(lambda v, _: f"{abs(v):,.0f}")
    clean(ax)
    legend(fig, [Patch(color=ORANGE, label="Hybrid → classical"), Patch(color=BLUE, label="Classical → hybrid")], h)
    save(fig, "06-flows")


# 7 -- which networks the upgrades happened on
def networks():
    names = {"396982": "Google Cloud", "20940": "Akamai (AS20940)", "16625": "Akamai (AS16625)",
             "16509": "Amazon (AS16509)", "14618": "Amazon (AS14618)", "8075": "Microsoft",
             "2635": "Automattic (WordPress.com)", "15169": "Google", "47583": "Hostinger", "35280": "F5",
             "24940": "Hetzner", "14061": "DigitalOcean", "16276": "OVH", "200325": "bunny.net",
             "54113": "Fastly", "19551": "Imperva"}
    N = P["networks"][:10]
    h = 2.5 + 0.5 * len(N)
    fig, (ax,) = figure(10.5, h, "Where the upgrades happened",
                        "Hybrid share of each network's domains, July and December (Worker-measurable, TLS 1.3 both times)",
                        f"Random sample of {P['panel']:,} matched domains; network = origin AS of the address the domain resolved to in December.\n"
                        f"The ten networks with the most upgrades are shown. They hold {sum(x['ch'] for x in N):,} of the {P['total']['ch']:,} upgrades in the sample.",
                        left=0.31, right=0.94)
    a, b = [pct(x["jul"], x["n"]) for x in N], [pct(x["dec"], x["n"]) for x in N]
    ys = list(range(len(N)))
    dumbbell(ax, ys, a, b)
    for y, x1, x in zip(ys, b, N):
        ax.text(105, y, f"+{x['ch']:,} domains", va="center", ha="left", fontsize=10)
    ax.set_yticks(ys, [f"{names.get(x['asn'], x['name'].split(' - ')[0])}  (n={x['n']:,})" for x in N])
    ax.set_ylim(len(N) - 0.5, -0.5)
    ax.set_xlim(-3, 124)
    ax.set_xticks([0, 25, 50, 75, 100])
    ax.xaxis.set_major_formatter(lambda v, _: f"{v:.0f}%")
    clean(ax)
    legend(fig, RUNS_LEGEND, h)
    save(fig, "07-networks")


for fn in (headline, tls_mix, strata, colos, certs, flows, networks):
    fn()
print("charts written to", OUT)
