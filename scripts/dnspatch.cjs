// dnspatch.cjs — make any Node process (e.g. wrangler) bypass a wedged systemd-resolved.
//
// WHY (NOTES.md §7): this host's nsswitch routes `hosts` through systemd-resolved, which we
// wedged with a storm of NXDOMAIN lookups. Afterwards glibc getaddrinfo() blocks forever, so
// wrangler ("The request to Cloudflare's API timed out"), curl and python all fail — while dig
// and c-ares keep working because they read /etc/resolv.conf directly.
//
// Node's dns.lookup() is a thin wrapper over getaddrinfo, so we replace it with c-ares
// (dns.Resolver), which Node implements independently of glibc. This changes only how names are
// resolved locally; nothing about the requests on the wire.
//
// Usage:  NODE_OPTIONS="--require $PWD/scripts/dnspatch.cjs" npx wrangler deploy

const dns = require("dns");

const resolver = new dns.Resolver({ timeout: 5000, tries: 2 });
resolver.setServers(["1.1.1.1", "8.8.8.8", "9.9.9.9"]);

function lookup(hostname, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  options = options || {};
  const all = !!options.all;

  const done6 = (errFirst) =>
    resolver.resolve6(hostname, (e6, a6) => {
      if (e6 || !a6 || !a6.length) {
        const err = errFirst || e6 || new Error(`ENOTFOUND ${hostname}`);
        err.code = err.code || "ENOTFOUND";
        return callback(err);
      }
      if (all) return callback(null, a6.map((address) => ({ address, family: 6 })));
      return callback(null, a6[0], 6);
    });

  if (options.family === 6) return done6(null);

  resolver.resolve4(hostname, (e4, a4) => {
    if (e4 || !a4 || !a4.length) return done6(e4);
    if (all) return callback(null, a4.map((address) => ({ address, family: 4 })));
    return callback(null, a4[0], 4);
  });
}

// Preserve the shape callers expect.
lookup.__promisify__ = (hostname, options) =>
  new Promise((resolve, reject) => {
    lookup(hostname, options || {}, (err, address, family) => {
      if (err) return reject(err);
      if (options && options.all) return resolve(address);
      resolve({ address, family });
    });
  });

dns.lookup = lookup;
if (dns.promises) {
  dns.promises.lookup = (hostname, options) => lookup.__promisify__(hostname, options);
}
