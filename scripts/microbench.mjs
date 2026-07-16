// microbench.mjs — measure pure CPU cost of the compute path (ClientHello build + full
// ServerHello parse) over a REAL captured response flight. workerd and Node share the same
// V8, so this is a faithful proxy for the Worker's per-domain CPU (network I/O is free
// wall-clock and does not count against the 10 ms budget).

import net from "node:net";
import { buildClientHello } from "../src/clienthello.js";
import { extractRecords, reassembleHandshakes, parseServerHello } from "../src/parse.js";
import { HS } from "../src/codepoints.js";

function capture(host, port = 443, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const sock = net.connect({ host, port });
    const timer = setTimeout(() => { sock.destroy(); reject(new Error("timeout")); }, timeoutMs);
    sock.on("connect", () => sock.write(Buffer.from(buildClientHello(host, "tls13"))));
    sock.on("data", (c) => {
      buf = Buffer.concat([buf, c]);
      const u8 = new Uint8Array(buf);
      const { messages } = reassembleHandshakes(extractRecords(u8).records);
      if (messages.find((m) => m.type === HS.server_hello)) {
        clearTimeout(timer); sock.destroy(); resolve(u8);
      }
    });
    sock.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

const host = process.argv[2] || "www.google.com";
const flight = await capture(host);
console.log(`captured ${flight.length} bytes of ${host} response flight`);

// warm up
for (let i = 0; i < 5000; i++) buildClientHello(host, "tls13");

const N = 200000;

// build-only
let t = process.hrtime.bigint();
for (let i = 0; i < N; i++) buildClientHello(host, "tls13");
const buildNs = Number(process.hrtime.bigint() - t) / N;

// parse-only (extractRecords + reassemble + parseServerHello)
t = process.hrtime.bigint();
for (let i = 0; i < N; i++) {
  const { records } = extractRecords(flight);
  const { messages } = reassembleHandshakes(records);
  const sh = messages.find((m) => m.type === HS.server_hello);
  parseServerHello(sh.body);
}
const parseNs = Number(process.hrtime.bigint() - t) / N;

const perDomainUs = (buildNs + parseNs) / 1000;
console.log(`build ClientHello:  ${buildNs.toFixed(0)} ns/op`);
console.log(`parse ServerHello:  ${parseNs.toFixed(0)} ns/op`);
console.log(`CPU per domain (build+parse): ${perDomainUs.toFixed(1)} us`);
console.log(`=> domains fitting in 10 ms CPU budget: ~${Math.floor(10000 / perDomainUs)}`);
