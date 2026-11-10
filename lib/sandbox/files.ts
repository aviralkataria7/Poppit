import 'server-only';
import path from 'node:path';
import type { Sandbox } from '@e2b/desktop';
import { SANDBOX_ROOT } from './manager';

// File access inside a campaign's sandbox, limited to /campaign so agents can't touch system files.

const MAX_READ_CHARS = 20_000;

/** Resolves a path (absolute or relative to /campaign) and refuses anything outside /campaign. */
export function resolveCampaignPath(input: string): string {
  const resolved = path.posix.resolve(SANDBOX_ROOT, input.trim() || '.');
  if (resolved !== SANDBOX_ROOT && !resolved.startsWith(`${SANDBOX_ROOT}/`)) {
    throw new Error(`Only files under ${SANDBOX_ROOT} can be used (got "${input}").`);
  }
  return resolved;
}

export async function readText(sandbox: Sandbox, file: string): Promise<string> {
  const text = await sandbox.files.read(resolveCampaignPath(file));
  return text.length > MAX_READ_CHARS ? `${text.slice(0, MAX_READ_CHARS)}\n…[truncated]` : text;
}

export async function readBytes(sandbox: Sandbox, file: string): Promise<Uint8Array> {
  return sandbox.files.read(resolveCampaignPath(file), { format: 'bytes' });
}

export async function writeText(sandbox: Sandbox, file: string, content: string): Promise<string> {
  const target = resolveCampaignPath(file);
  await sandbox.files.write(target, content);
  return target;
}

export async function writeBytes(sandbox: Sandbox, file: string, data: Uint8Array): Promise<string> {
  const target = resolveCampaignPath(file);
  await sandbox.files.write(target, new Blob([Buffer.from(data)]));
  return target;
}

export async function listDir(sandbox: Sandbox, dir: string): Promise<{ name: string; path: string; type: string; size: number }[]> {
  const entries = await sandbox.files.list(resolveCampaignPath(dir));
  return entries.map((e) => ({ name: e.name, path: e.path, type: String(e.type), size: e.size }));
}

export async function removePath(sandbox: Sandbox, file: string): Promise<string> {
  const target = resolveCampaignPath(file);
  if (target === SANDBOX_ROOT || Object.values({ r: `${SANDBOX_ROOT}/research`, a: `${SANDBOX_ROOT}/assets`, o: `${SANDBOX_ROOT}/output` }).includes(target)) {
    throw new Error('The campaign folders themselves cannot be deleted.');
  }
  await sandbox.files.remove(target);
  return target;
}

/** Every file under a folder (recursively), for saving a campaign's work when it ends. */
export async function listFilesRecursive(sandbox: Sandbox, dir: string): Promise<string[]> {
  const res = await sandbox.commands.run(`find ${JSON.stringify(resolveCampaignPath(dir))} -type f -size -50M`, { user: 'root' }).catch(() => null);
  return res?.stdout.split('\n').map((l) => l.trim()).filter(Boolean) ?? [];
}

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json',
  '.html': 'text/html', '.mp4': 'video/mp4', '.svg': 'image/svg+xml',
};

export const mimeFor = (file: string) => MIME[path.posix.extname(file).toLowerCase()] ?? 'application/octet-stream';
