// Google Drive links, safe for the browser and the server. A Drive file is referenced everywhere
// (storyboards, chat attachments) by its canonical link; the file itself is never stored by Poppit.

const ID = /^[\w-]{10,200}$/;

export const driveUrl = (id: string) => `https://drive.google.com/file/d/${id}/view`;

/** The file id in a Drive link (drive.google.com/file/d/…, open?id=…, uc?id=…, drive.usercontent…), or null. */
export function driveIdOf(link: string): string | null {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    return null;
  }
  if (!/^(drive|docs)\.google\.com$|^drive\.usercontent\.google\.com$/.test(u.hostname)) return null;
  const id = u.pathname.match(/\/file\/d\/([\w-]+)/)?.[1] ?? u.searchParams.get('id');
  return id && ID.test(id) ? id : null;
}

export const isDriveUrl = (url: string | null | undefined) => !!url && driveIdOf(url) !== null;

/** A small preview image for a Drive file (served through Poppit with the user's access). */
export const driveThumb = (url: string) => {
  const id = driveIdOf(url);
  return id ? `/api/drive/files/${id}/thumbnail` : null;
};
