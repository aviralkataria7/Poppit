import 'server-only';
import { execFile, spawn } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

// A public link to one file on this computer, for Instagram to download a Reel when there's no
// cloud storage to put it on (Firebase Storage needs the paid plan). A tiny local server serves only
// that file, under a random path, and a Cloudflare quick tunnel (`cloudflared`, no account needed)
// makes it reachable from the internet. `remove` closes both as soon as the Reel is out.

const CLOUDFLARED = process.env.CLOUDFLARED_PATH || 'cloudflared';
const execFileAsync = promisify(execFile);

/**
 * Free quick tunnels sometimes fail to start (Cloudflare gives no uptime guarantee), and right after
 * the laptop wakes up the internet can take a few minutes to come back. Each round tries Cloudflare,
 * then Pinggy (a second free tunnel over ssh, no account needed, 60 minutes per tunnel) in case
 * Cloudflare's quick tunnels are down; five rounds over ~8 minutes. (localhost.run was tried too: its
 * free tier sends ~1 KB/s, far too slow for Instagram to fetch a Reel.)
 */
const WAITS_MS = [15_000, 30_000, 60_000, 120_000];
const PROVIDERS = [
  { name: 'Cloudflare', open: openTunnel },
  { name: 'Pinggy', open: openPinggy },
] as const;
export async function tunnelFile(file: string, contentType: string): Promise<{ url: string; remove: () => Promise<void> }> {
  let last: unknown;
  for (let attempt = 0; attempt <= WAITS_MS.length; attempt++) {
    for (const provider of PROVIDERS) {
      try {
        return await provider.open(file, contentType);
      } catch (error) {
        last = error;
        console.warn(`${provider.name} tunnel attempt ${attempt + 1} failed:`, error instanceof Error ? error.message.slice(0, 200) : error);
      }
    }
    if (attempt < WAITS_MS.length) await new Promise((r) => setTimeout(r, WAITS_MS[attempt]));
  }
  throw last;
}

/** cloudflared's own error lines (its log also prints a long terms-of-use notice that isn't the problem). */
const errLines = (log: string) =>
  log.split('\n').filter((l) => / ERR /.test(l)).map((l) => l.replace(/^\S+\s+ERR\s+/, '')).slice(-3).join(' · ') || 'No connection to Cloudflare.';

/** A local server that serves only `file`, under a random path, on a free port of 127.0.0.1. */
async function serveFile(file: string, contentType: string): Promise<{ server: http.Server; route: string; port: number }> {
  const { size } = await stat(file);
  const route = `/${randomBytes(24).toString('hex')}.mp4`;

  const server = http.createServer((req, res) => {
    if (req.url?.split('?')[0] !== route || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404).end();
      return;
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let start = 0;
    let end = size - 1;
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        return;
      }
    }
    const partial = Boolean(range && (range[1] || range[2]));
    res.writeHead(partial ? 206 : 200, {
      'Content-Type': contentType,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file, { start, end }).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  return { server, route, port };
}

/** Is `url` downloadable right now? `ip` pins the address (skips the computer's DNS cache). */
const reachable = (url: string, host: string, ip?: string) =>
  execFileAsync('curl', ['-sS', '-o', '/dev/null', '-w', '%{http_code}', '-I', '--max-time', '10', ...(ip ? ['--resolve', `${host}:443:${ip}`] : []), url])
    .then(({ stdout }) => stdout.trim() === '200')
    .catch(() => false);

/** Same as openTunnel, through Pinggy (`ssh -R` to a.pinggy.io), for when Cloudflare's quick tunnels are down. */
async function openPinggy(file: string, contentType: string): Promise<{ url: string; remove: () => Promise<void> }> {
  const { server, route, port } = await serveFile(file, contentType);
  const proc = spawn('ssh', ['-p', '443', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes', '-R', `0:127.0.0.1:${port}`, 'a.pinggy.io'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const remove = async () => {
    proc.kill();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  try {
    const base = await new Promise<string>((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(new Error("The Pinggy tunnel didn't start in time.")), 30_000);
      const onData = (chunk: Buffer) => {
        log += chunk.toString();
        // Its banner also links its dashboard; the tunnel's own address is on a *.pinggy*.link host.
        const m = log.match(/https:\/\/[a-z0-9-]+\.[a-z0-9.-]*pinggy[a-z0-9-]*\.link/);
        if (m) {
          clearTimeout(timer);
          resolve(m[0]);
        }
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('error', (e) => {
        clearTimeout(timer);
        reject(new Error(`Couldn't start ssh: ${e.message}`));
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Pinggy stopped (code ${code}).`));
      });
    });
    const url = `${base}${route}`;
    const host = new URL(base).hostname;
    const deadline = Date.now() + 60_000;
    while (!(await reachable(url, host))) {
      if (Date.now() > deadline) throw new Error("The Pinggy tunnel started but the video wasn't reachable through it.");
      await new Promise((r) => setTimeout(r, 2000));
    }
    return { url, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}

async function openTunnel(file: string, contentType: string): Promise<{ url: string; remove: () => Promise<void> }> {
  const { server, route, port } = await serveFile(file, contentType);

  const proc = spawn(CLOUDFLARED, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const remove = async () => {
    proc.kill();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  try {
    const base = await new Promise<string>((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(new Error(`The Cloudflare tunnel didn't start in time (is the internet connected?). ${errLines(log)}`)), 45_000);
      // The address is printed before the tunnel is live: wait for its first registered connection too
      // (checking the address any earlier gets "not found" cached by the computer's DNS for a while).
      const onData = (chunk: Buffer) => {
        log += chunk.toString();
        const m = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m && /Registered tunnel connection/.test(log)) {
          clearTimeout(timer);
          resolve(m[0]);
        }
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('error', (e) => {
        clearTimeout(timer);
        reject(new Error(`Couldn't start cloudflared (is it installed? brew install cloudflared): ${e.message}`));
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`cloudflared stopped (code ${code}). ${errLines(log)}`));
      });
    });
    const url = `${base}${route}`;
    // Check the file is really reachable from the internet before giving the link to Instagram. The
    // address is looked up on Cloudflare's own DNS (1.1.1.1), not this computer's: a brand-new
    // address is often "not found" at first, and the computer's DNS then remembers that for a while.
    const host = new URL(base).hostname;
    const resolver = new Resolver();
    resolver.setServers(['1.1.1.1', '1.0.0.1']);
    const deadline = Date.now() + 60_000;
    for (;;) {
      const ip = await resolver.resolve4(host).then((a) => a[0]).catch(() => null);
      const ok = ip ? await reachable(url, host, ip) : false;
      if (ok) break;
      if (Date.now() > deadline) throw new Error("The Cloudflare tunnel started but the video wasn't reachable through it.");
      await new Promise((r) => setTimeout(r, 2000));
    }
    return { url, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}
