// pool.js — bounded-concurrency async map. Cloudflare Workers cap in-flight outbound
// connections at 6 per invocation (a 7th queues), so we keep concurrency at/below that.
export async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  const n = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}
