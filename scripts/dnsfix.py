"""dnsfix — bypass a wedged systemd-resolved for a specific hostname.

WHY (see NOTES.md §7): this host's /etc/nsswitch.conf routes `hosts` through the `resolve`
NSS module (systemd-resolved). A bulk scan of a domain list whose tail is full of dead domains
generated thousands of NXDOMAIN lookups and wedged systemd-resolved — after which
getaddrinfo() (and therefore curl, python urllib, and anything using glibc) hangs, while `dig`
and c-ares keep working because they read /etc/resolv.conf directly.

Rather than restart a system service on the operator's machine, we resolve the one hostname we
need with `dig` and monkeypatch socket.getaddrinfo to return it. TLS SNI and the HTTP Host
header still use the hostname, so the request is unchanged on the wire.

This is a workaround for a self-inflicted local fault, NOT a measurement shortcut: it affects
only how the driver reaches its own Worker, never how targets are probed.

Usage:  import dnsfix; dnsfix.pin("qgrove-probe.g5ix.workers.dev")
"""
import socket, subprocess

_real_getaddrinfo = socket.getaddrinfo
_pins = {}

def dig(host):
    """Resolve via dig (bypasses systemd-resolved). Returns an IPv4 string or None."""
    try:
        r = subprocess.run(["dig", "+short", "+time=3", "+tries=2", "A", host],
                           capture_output=True, text=True, timeout=15)
        for line in r.stdout.split():
            line = line.strip()
            # skip CNAME lines; take the first A record
            if line and line[0].isdigit() and line.count(".") == 3:
                return line
    except Exception:
        pass
    return None

def pin(host, ip=None):
    """Pin `host` to `ip` (or dig it) for all subsequent socket.getaddrinfo calls."""
    ip = ip or dig(host)
    if not ip:
        return None
    _pins[host] = ip

    def patched(h, port, family=0, type=0, proto=0, flags=0):
        if h in _pins:
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (_pins[h], port))]
        return _real_getaddrinfo(h, port, family, type, proto, flags)

    socket.getaddrinfo = patched
    return ip

def healthy(timeout=6):
    """True if glibc getaddrinfo works (i.e. systemd-resolved recovered).

    NB: socket.setdefaulttimeout does NOT bound getaddrinfo — a wedged resolver blocks
    indefinitely — so run the probe in a subprocess we can actually kill.
    """
    try:
        r = subprocess.run(
            [__import__("sys").executable, "-c",
             "import socket; socket.getaddrinfo('cloudflare.com', 443); print('ok')"],
            capture_output=True, text=True, timeout=timeout)
        return r.stdout.strip() == "ok"
    except Exception:
        return False
