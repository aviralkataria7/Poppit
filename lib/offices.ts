import fs from 'node:fs/promises';
import path from 'node:path';
import { cache } from 'react';

export type Office = { id: string; name: string; src: string };

/**
 * The AI agent office every campaign uses (the only one configured: 6 desks, the 4 agents plus
 * 2 "TBD" desks). Campaigns created with an office that no longer exists show this one.
 */
export const DEFAULT_OFFICE_ID = 'Six-Desk Creative Studio Grid.png';
export const resolveOfficeId = (officeId: string | null | undefined) => (officeId === DEFAULT_OFFICE_ID ? officeId : DEFAULT_OFFICE_ID);

const OFFICES_DIR = path.join(process.cwd(), 'public', 'offices');
const IMAGE_EXT = /\.(png|jpe?g|webp|avif)$/i;

// Every image in public/offices is an AI agent office the user can pick.
// The file name is the id; a readable name is derived from it.
export const listOffices = cache(async (): Promise<Office[]> => {
  const files = await fs.readdir(OFFICES_DIR).catch(() => [] as string[]);
  return files
    .filter((file) => IMAGE_EXT.test(file))
    .sort((a, b) => a.localeCompare(b))
    .map((file) => ({
      id: file,
      name: file
        .replace(IMAGE_EXT, '')
        .split(/[-_\s]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' '),
      src: `/offices/${encodeURIComponent(file)}`,
    }));
});
