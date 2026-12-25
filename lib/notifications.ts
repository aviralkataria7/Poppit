import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';

// The bell in the header. One document per notification in users/{uid}/notifications:
//   { kind, title, body, href, campaignId, read, createdAt }
// Written when something needs the user or finished: an agent needs them (login or a question),
// a plan finished or failed, a post was published or failed. Kept to the latest 100.

export type NotificationKind = 'needs_you' | 'question' | 'plan_done' | 'plan_failed' | 'post_published' | 'post_failed';
export type Notification = { id: string; kind: NotificationKind; title: string; body: string; href: string; read: boolean; createdAt: number };

const KEEP = 100;
const ref = (uid: string) => getAdminDb().collection('users').doc(uid).collection('notifications');

/** Adds a notification. Never throws: a notification must not break the work that triggered it. */
export async function notify(uid: string, n: { kind: NotificationKind; title: string; body?: string; href: string; campaignId?: string | null }): Promise<void> {
  try {
    await ref(uid).add({ kind: n.kind, title: n.title.slice(0, 140), body: (n.body ?? '').slice(0, 300), href: n.href, campaignId: n.campaignId ?? null, read: false, createdAt: Timestamp.now() });
    // Trim the oldest beyond KEEP (cheap: only when there are more).
    const old = await ref(uid).orderBy('createdAt', 'desc').offset(KEEP).limit(50).get();
    if (!old.empty) {
      const batch = getAdminDb().batch();
      old.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (error) {
    console.error('Saving a notification failed:', error);
  }
}

/** Just the unread count: one read (a count query), cheap enough to poll. */
export async function countUnreadNotifications(uid: string): Promise<number> {
  return (await ref(uid).where('read', '==', false).count().get()).data().count;
}

export async function listNotifications(uid: string, limit = 30): Promise<{ items: Notification[]; unread: number }> {
  const [snap, unread] = await Promise.all([ref(uid).orderBy('createdAt', 'desc').limit(limit).get(), ref(uid).where('read', '==', false).count().get()]);
  return {
    items: snap.docs.map((d) => ({
      id: d.id,
      kind: d.get('kind'),
      title: d.get('title') ?? '',
      body: d.get('body') ?? '',
      href: d.get('href') ?? '/dashboard',
      read: d.get('read') === true,
      createdAt: (d.get('createdAt') as Timestamp | undefined)?.toMillis() ?? 0,
    })),
    unread: unread.data().count,
  };
}

/** Marks the given notifications (or all of them) as read. */
export async function markRead(uid: string, ids: string[] | 'all'): Promise<void> {
  const db = getAdminDb();
  const docs = ids === 'all' ? (await ref(uid).where('read', '==', false).limit(400).get()).docs.map((d) => d.ref) : ids.slice(0, 100).map((id) => ref(uid).doc(id));
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    docs.slice(i, i + 400).forEach((r) => batch.update(r, { read: true }));
    await batch.commit().catch(() => {});
  }
}
