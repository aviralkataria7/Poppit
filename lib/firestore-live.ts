import 'server-only';
import type { Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';

// Query results kept current by a Firestore listener, for data the UI polls every few seconds.
//
// A plain `get()` bills one read per matching document on every poll, so a page polling a campaign's
// tasks every 3 seconds used up the free daily read quota in an hour or two. A listener bills each
// document once when it starts and then one read per document that changes, and every poll in
// between is answered from memory. Listeners nobody has asked for in a while are closed.

const IDLE_MS = 5 * 60_000;
const MAX_LISTENERS = 50;

type Entry = { docs: QueryDocumentSnapshot[] | null; ready: Promise<void>; lastUsed: number; stop: () => void };

// On globalThis so a dev-server reload of this module doesn't leave the old listeners running.
const store = globalThis as typeof globalThis & { __poppitLiveQueries?: Map<string, Entry> };
const entries = (store.__poppitLiveQueries ??= new Map<string, Entry>());

function close(key: string) {
  entries.get(key)?.stop();
  entries.delete(key);
}

function sweep(now: number) {
  for (const [key, entry] of entries) if (now - entry.lastUsed > IDLE_MS) close(key);
  // Never let a burst of distinct queries pile up listeners: drop the least recently used.
  while (entries.size > MAX_LISTENERS) close([...entries].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0][0]);
}

/** The documents matching `query`, from a listener shared by every caller passing the same `key`. */
export async function liveDocs(key: string, query: Query): Promise<QueryDocumentSnapshot[]> {
  const now = Date.now();
  sweep(now);
  let entry = entries.get(key);
  if (!entry) {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const created: Entry = { docs: null, ready: new Promise((res, rej) => ((resolve = res), (reject = rej))), lastUsed: now, stop: () => {} };
    created.stop = query.onSnapshot(
      (snap) => {
        created.docs = snap.docs;
        resolve();
      },
      (error) => {
        // The listener is dead (quota, permissions, network): forget it, so the next call starts a
        // new one instead of serving results that no longer update.
        if (entries.get(key) === created) entries.delete(key);
        reject(error);
      },
    );
    entries.set(key, created);
    entry = created;
  }
  entry.lastUsed = now;
  await entry.ready;
  return entry.docs ?? [];
}
