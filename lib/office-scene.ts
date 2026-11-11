import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { roleForDesk, TBD_ROLE, type AgentRole } from './agent-roles';

// Server-only loader for AI agent office scenes exported from the office studio.
//
// Each office picked in a campaign (`campaign.officeId`, an image file name in public/offices)
// may have a matching scene bundle at office-studio/{name}.json:
//
//   office { width, height, background: dataURL }          -> the coordinate space + backdrop
//   seats[] { x, y, width, zIndex, character }              -> x/y is the sprite's TOP-LEFT corner,
//                                                              width its rendered width, in office px
//   character { width, height, sprite, animations: { [name]: frame[] } }
//
// Bundles are 10–13MB because every image is inlined as base64, so they never go to the browser.
// We decode them once per process and serve each image from /api/office-scene/{name}/{asset}.

const SCENES_DIR = path.join(process.cwd(), 'office-studio');
const PUBLIC_DIR = path.join(process.cwd(), 'public');
const IMAGE_EXT = /\.(png|jpe?g|webp|avif)$/i;
const MAX_CACHED_SCENES = 4;

export type OfficeCharacter = {
  id: string;
  name: string;
  /** Natural size of the frames; only the aspect ratio matters for layout. */
  width: number;
  height: number;
  animation: string;
  frames: string[];
};

export type OfficeSeat = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  zIndex: number;
  /** The job this desk's agent does on the social media team. */
  role: AgentRole;
  /** A desk without an agent yet (shown as "TBD", not selectable). */
  vacant: boolean;
  character: OfficeCharacter;
};

export type OfficeScene = {
  name: string;
  width: number;
  height: number;
  background: string;
  seats: OfficeSeat[];
};

type Asset = { body: Buffer; type: string };
type LoadedScene = { scene: OfficeScene; assets: Map<string, Asset> };

type RawScene = {
  office?: { width?: number; height?: number; background?: string; backupBackground?: string };
  seats?: {
    id?: string; label?: string; x?: number; y?: number; width?: number; zIndex?: number;
    character?: {
      id?: string; name?: string; width?: number; height?: number; sprite?: string;
      animations?: Record<string, string[]>;
    };
  }[];
};

const cache = new Map<string, Promise<LoadedScene | null>>();

/** The scene name for an office id: its file name without the image extension. */
export function sceneNameForOffice(officeId: string) {
  return officeId.replace(IMAGE_EXT, '');
}

function isSafeName(name: string) {
  return name.length > 0 && name === path.basename(name) && !name.startsWith('.');
}

function decodeDataUrl(url: string): Asset | null {
  const match = /^data:([\w/+.-]+);base64,(.*)$/s.exec(url);
  return match ? { type: match[1], body: Buffer.from(match[2], 'base64') } : null;
}

const sceneFile = (name: string) => path.join(SCENES_DIR, `${name}.json`);

async function load(name: string, mtimeMs: number): Promise<LoadedScene | null> {
  const raw = await fs.readFile(sceneFile(name), 'utf8').catch(() => null);
  if (!raw) return null;

  const data = JSON.parse(raw) as RawScene;
  const office = data.office;
  if (!office?.width || !office?.height) return null;

  const assets = new Map<string, Asset>();
  const version = Math.floor(mtimeMs).toString(36);
  const base = `/api/office-scene/${encodeURIComponent(name)}`;

  // Inline images become served assets; plain paths are kept only if the file exists in public/.
  const resolve = (src: string | undefined, key: string): string | null => {
    if (!src) return null;
    const asset = src.startsWith('data:') ? decodeDataUrl(src) : null;
    if (asset) {
      assets.set(key, asset);
      return `${base}/${key}?v=${version}`;
    }
    if (src.startsWith('/') && existsSync(path.join(PUBLIC_DIR, src))) return src;
    return null;
  };

  const background = resolve(office.background, 'bg') ?? resolve(office.backupBackground, 'bg');
  if (!background) return null;

  const seats: OfficeSeat[] = [];
  (data.seats ?? []).forEach((seat, i) => {
    const c = seat.character;
    if (!c?.width || !c?.height || seat.x == null || seat.y == null || !seat.width) return;

    const [animation, rawFrames] = Object.entries(c.animations ?? {}).find(([, f]) => f?.length) ?? ['idle', []];
    const sources = rawFrames.length ? rawFrames : [c.sprite];
    const frames = sources
      .map((src, f) => resolve(src, `s${i}-${f}`))
      .filter((u): u is string => u !== null);

    if (frames.length === 0) {
      console.warn(`[office-scene] "${name}": skipping ${seat.label ?? `seat ${i}`} — its frames are not embedded or not found in public/ (e.g. ${sources[0]?.slice(0, 60)})`);
      return;
    }

    seats.push({
      id: seat.id ?? `seat-${i}`,
      label: seat.label ?? `Desk ${i + 1}`,
      x: seat.x,
      y: seat.y,
      width: seat.width,
      zIndex: seat.zIndex ?? i + 1,
      // By desk position, so a desk keeps its role even if another desk is skipped.
      role: roleForDesk(i),
      vacant: roleForDesk(i).id === TBD_ROLE.id,
      character: { id: c.id ?? `agent-${i}`, name: c.name ?? `Agent ${i + 1}`, width: c.width, height: c.height, animation, frames },
    });
  });

  return { scene: { name, width: office.width, height: office.height, background, seats }, assets };
}

async function getLoaded(name: string): Promise<LoadedScene | null> {
  if (!isSafeName(name)) return null;
  const stat = await fs.stat(sceneFile(name)).catch(() => null);
  if (!stat) return null;

  // Keyed by modification time so a re-exported bundle is picked up without a restart.
  const key = `${name}@${stat.mtimeMs}`;
  let entry = cache.get(key);
  if (!entry) {
    for (const k of cache.keys()) if (k.startsWith(`${name}@`)) cache.delete(k);
    entry = load(name, stat.mtimeMs).catch((err) => {
      console.error(`[office-scene] failed to load "${name}"`, err);
      cache.delete(key);
      return null;
    });
    cache.set(key, entry);
    // Decoded scenes hold several MB of images; keep only the most recent few.
    while (cache.size > MAX_CACHED_SCENES) cache.delete(cache.keys().next().value!);
  }
  return entry;
}

/** The layout manifest for a campaign's office, or null if it has no scene bundle. */
export async function getOfficeScene(officeId: string): Promise<OfficeScene | null> {
  return (await getLoaded(sceneNameForOffice(officeId)))?.scene ?? null;
}

/** One decoded image from a scene bundle (served by the office-scene route). */
export async function getOfficeSceneAsset(name: string, key: string): Promise<Asset | null> {
  return (await getLoaded(name))?.assets.get(key) ?? null;
}
