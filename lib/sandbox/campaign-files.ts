import 'server-only';
import path from 'node:path';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { resolveCampaignPath } from './files';

// The campaign's /campaign folder without an E2B desktop: text files kept in Firestore, one
// document per file, under campaigns/{id}/files. Same paths and folders as the sandbox
// (/campaign/research, /campaign/assets, /campaign/output), so agents and End campaign work the
// same with either computer. Binary media goes to ImageKit instead (the image tools already do).

const MAX_BYTES = 500_000;

const filesRef = (campaignId: string) => getAdminDb().collection('campaigns').doc(campaignId).collection('files');
/** Firestore ids can't contain "/": the path is encoded. */
const idFor = (file: string) => Buffer.from(file).toString('base64url');

export async function readCampaignFile(campaignId: string, input: string): Promise<string> {
  const file = resolveCampaignPath(input);
  const doc = await filesRef(campaignId).doc(idFor(file)).get();
  if (!doc.exists) throw new Error(`No file at ${file}. Use list to see what exists.`);
  return String(doc.get('content') ?? '');
}

export async function writeCampaignFile(campaignId: string, input: string, content: string): Promise<string> {
  const file = resolveCampaignPath(input);
  const size = Buffer.byteLength(content, 'utf8');
  if (size > MAX_BYTES) throw new Error(`That file is too large (${Math.round(size / 1000)} KB; up to ${MAX_BYTES / 1000} KB). Split it into smaller files.`);
  const now = Timestamp.now();
  await filesRef(campaignId).doc(idFor(file)).set({ path: file, dir: path.posix.dirname(file), content, size, updatedAt: now }, { merge: true });
  return file;
}

export async function listCampaignFiles(campaignId: string, input: string): Promise<{ name: string; path: string; type: 'file' | 'dir'; size: number }[]> {
  const dir = resolveCampaignPath(input).replace(/\/+$/, '');
  const snap = await filesRef(campaignId).get();
  const out = new Map<string, { name: string; path: string; type: 'file' | 'dir'; size: number }>();
  for (const d of snap.docs) {
    const file = String(d.get('path'));
    if (!file.startsWith(dir + '/')) continue;
    const rest = file.slice(dir.length + 1);
    const [first, ...more] = rest.split('/');
    if (more.length) out.set(`${dir}/${first}`, { name: first, path: `${dir}/${first}`, type: 'dir', size: 0 });
    else out.set(file, { name: first, path: file, type: 'file', size: Number(d.get('size') ?? 0) });
  }
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export async function removeCampaignFile(campaignId: string, input: string): Promise<string> {
  const file = resolveCampaignPath(input);
  await filesRef(campaignId).doc(idFor(file)).delete();
  return file;
}

/** Every file (path and content), for saving them when the campaign ends. */
export async function allCampaignFiles(campaignId: string): Promise<{ path: string; content: string }[]> {
  const snap = await filesRef(campaignId).get();
  return snap.docs.map((d) => ({ path: String(d.get('path')), content: String(d.get('content') ?? '') }));
}
