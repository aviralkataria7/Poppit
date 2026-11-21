import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import type { Storyboard } from './storyboard';
import type { Inspiration } from './inspiration';

// Video projects (Video Studio): users/{uid}/videoProjects/{id}. Every video the Video Editor or
// the user makes is a project, so it can be edited and rendered again; a render updates the same
// draft on the Posts page.

export type VideoStatus = 'draft' | 'rendering' | 'ready' | 'failed';

export type VideoProject = {
  id: string;
  campaignId: string | null;
  title: string;
  storyboard: Storyboard;
  caption: string;
  hashtags: string[];
  platform: 'instagram' | 'youtube';
  /** The reel the user shared as style inspiration (its recipe only). */
  inspiration: Inspiration | null;
  status: VideoStatus;
  videoUrl: string | null;
  posterUrl: string | null;
  duration: number | null;
  draftId: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  renderedAt: number | null;
};

const ref = (uid: string) => getAdminDb().collection('users').doc(uid).collection('videoProjects');
const ms = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : null);

function toProject(doc: FirebaseFirestore.DocumentSnapshot): VideoProject {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    campaignId: d.campaignId ?? null,
    title: d.title ?? 'Video',
    storyboard: d.storyboard,
    caption: d.caption ?? '',
    hashtags: Array.isArray(d.hashtags) ? d.hashtags : [],
    platform: d.platform === 'youtube' ? 'youtube' : 'instagram',
    inspiration: d.inspiration ?? null,
    status: d.status ?? 'draft',
    videoUrl: d.videoUrl ?? null,
    posterUrl: d.posterUrl ?? null,
    duration: typeof d.duration === 'number' ? d.duration : null,
    draftId: d.draftId ?? null,
    error: d.error ?? null,
    createdAt: ms(d.createdAt) ?? 0,
    updatedAt: ms(d.updatedAt) ?? 0,
    renderedAt: ms(d.renderedAt),
  };
}

export async function createProject(uid: string, p: Pick<VideoProject, 'campaignId' | 'storyboard' | 'caption' | 'hashtags' | 'platform'> & { status?: VideoStatus; inspiration?: Inspiration | null }): Promise<VideoProject> {
  const now = Timestamp.now();
  const doc = ref(uid).doc();
  await doc.set({ ...p, inspiration: p.inspiration ?? null, title: p.storyboard.title, status: p.status ?? 'draft', videoUrl: null, posterUrl: null, duration: null, draftId: null, error: null, createdAt: now, updatedAt: now, renderedAt: null });
  return toProject(await doc.get());
}

export async function getProject(uid: string, id: string): Promise<VideoProject | null> {
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) return null;
  const doc = await ref(uid).doc(id).get();
  return doc.exists ? toProject(doc) : null;
}

/** The campaign's projects, newest first. */
export async function listProjects(uid: string, campaignId: string): Promise<VideoProject[]> {
  const snap = await ref(uid).where('campaignId', '==', campaignId).get();
  return snap.docs.map(toProject).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function updateProject(uid: string, id: string, patch: Partial<Omit<VideoProject, 'id' | 'createdAt' | 'updatedAt' | 'renderedAt'>> & { renderedAt?: number }) {
  const { renderedAt, ...rest } = patch;
  await ref(uid)
    .doc(id)
    .update({ ...rest, ...(rest.storyboard ? { title: rest.storyboard.title } : {}), ...(renderedAt ? { renderedAt: Timestamp.fromMillis(renderedAt) } : {}), updatedAt: Timestamp.now() });
}

/** Starts a render unless one is running (atomic). */
export async function claimRender(uid: string, id: string): Promise<boolean> {
  const doc = ref(uid).doc(id);
  return getAdminDb().runTransaction(async (tx) => {
    const snap = await tx.get(doc);
    if (!snap.exists) return false;
    // A render that's been "rendering" for 15 minutes died with its worker: allow a new one.
    const since = (snap.get('updatedAt') as Timestamp | undefined)?.toMillis() ?? 0;
    if (snap.get('status') === 'rendering' && Date.now() - since < 15 * 60_000) return false;
    tx.update(doc, { status: 'rendering', error: null, updatedAt: Timestamp.now() });
    return true;
  });
}

export async function deleteProject(uid: string, id: string) {
  await ref(uid).doc(id).delete();
}
