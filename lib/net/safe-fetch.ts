import 'server-only';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// Fetching a URL a user typed in, from the server, without letting it reach internal machines
// (localhost, the cloud metadata service, private networks). Every hop of a redirect is checked,
// and responses are size- and time-limited.

const MAX_REDIRECTS = 4;

function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true;
    const mapped = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast, reserved
  );
}

/** Throws unless the URL is http(s) on a public address. */
async function assertPublic(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https links can be imported.');
  if (url.username || url.password) throw new Error('Links with a username or password can’t be imported.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('That address isn’t a public website.');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new Error('That website couldn’t be found. Check the address.');
  if (addresses.some((a) => isPrivateIp(a.address))) throw new Error('That address isn’t a public website.');
}

/** Normalises what the user typed ("akmg.com" → https://akmg.com/). */
export function toUrl(input: string): URL {
  const raw = input.trim();
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  if (!url.hostname.includes('.')) throw new Error('Enter a website address like akmg.com.');
  return url;
}

/** GET a public URL; returns the final URL and the body (up to `maxBytes`). */
export async function safeFetch(input: URL, opts: { maxBytes: number; timeoutMs?: number; accept?: string }): Promise<{ url: URL; type: string; body: Buffer }> {
  let url = input;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 15_000);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PoppitBrandImport/1.0)', Accept: opts.accept ?? '*/*' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, url);
      continue;
    }
    if (!res.ok) throw new Error(`The website answered ${res.status}.`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > opts.maxBytes) throw new Error('That page is too large to read.');
    // Read up to maxBytes, then stop.
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > opts.maxBytes) {
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
      }
    }
    return { url, type: res.headers.get('content-type') ?? '', body: Buffer.concat(chunks) };
  }
  throw new Error('Too many redirects.');
}
