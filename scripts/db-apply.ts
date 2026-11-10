import { cert } from 'firebase-admin/app';
import { FieldValue, Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';

// Applies the database changes for agent orchestration to the Firebase project in .env:
//   1. Firestore index: the cron's collection-group query on tasks (status, scheduledAt)
//   2. campaigns: status and sandbox fields
//   3. tasks: fields added since they were created (agentType, campaignId, browsing, notes, …)
//   4. task runs: the result-record fields (campaign, agent, title, summary, data, sources, links)
// New collections (users/{uid}/drafts, users/{uid}/research) need no setup.
// Safe to run again: it only fills in what is missing.
//
//   npm run db:apply

type IndexField = { fieldPath: string; order: 'ASCENDING' | 'DESCENDING' };
const INDEXES: { collectionGroup: string; queryScope: 'COLLECTION' | 'COLLECTION_GROUP'; fields: IndexField[] }[] = [
  {
    collectionGroup: 'tasks',
    queryScope: 'COLLECTION_GROUP',
    fields: [
      { fieldPath: 'status', order: 'ASCENDING' },
      { fieldPath: 'scheduledAt', order: 'ASCENDING' },
    ],
  },
];

async function ensureIndexes(projectId: string) {
  const credential = cert({
    projectId,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
    privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, '\n'),
  });
  const { access_token: token } = await credential.getAccessToken();
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/collectionGroups`;

  for (const index of INDEXES) {
    const label = `${index.collectionGroup} (${index.fields.map((f) => f.fieldPath).join(', ')})`;
    const list = await fetch(`${base}/${index.collectionGroup}/indexes`, { headers: { Authorization: `Bearer ${token}` } });
    const existing = ((await list.json().catch(() => ({}))) as { indexes?: { queryScope: string; state: string; fields: { fieldPath: string; order?: string }[] }[] }).indexes ?? [];
    const match = existing.find(
      (i) =>
        i.queryScope === index.queryScope &&
        index.fields.every((f, n) => i.fields[n]?.fieldPath === f.fieldPath && i.fields[n]?.order === f.order),
    );
    if (match) {
      console.log(`✓ index ${label}: already exists (${match.state})`);
      continue;
    }
    const res = await fetch(`${base}/${index.collectionGroup}/indexes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ queryScope: index.queryScope, fields: index.fields }),
    });
    const body = await res.text();
    if (res.ok) console.log(`✓ index ${label}: created (builds in the background for a few minutes)`);
    else if (res.status === 409) console.log(`✓ index ${label}: already exists`);
    else if (res.status === 403) {
      console.warn(`✗ index ${label}: this service account isn't allowed to create indexes.`);
      console.warn(`  Create it in one click: ${await indexCreationLink(index.collectionGroup)}`);
      console.warn('  (or run: npx firebase-tools deploy --only firestore:indexes --project ' + projectId + ')');
    } else throw new Error(`Creating index ${label} failed: HTTP ${res.status} ${body.slice(0, 400)}`);
  }
}

/** Runs the query that needs the index; Firestore's error contains a link that creates it. */
async function indexCreationLink(collectionGroup: string): Promise<string> {
  try {
    await getAdminDb().collectionGroup(collectionGroup).where('status', '==', 'pending').where('scheduledAt', '<=', Timestamp.now()).limit(1).get();
    return '(the query already works, so the index exists)';
  } catch (error) {
    const match = /https:\/\/console\.firebase\.google\.com\S+/.exec(String((error as Error).message));
    return match ? match[0] : `https://console.firebase.google.com/project/${process.env.FIREBASE_PROJECT_ID}/firestore/indexes`;
  }
}

/** Writes updates in batches of up to 400. */
async function commitAll(updates: { ref: DocumentReference; data: Record<string, unknown> }[]) {
  const db = getAdminDb();
  for (let i = 0; i < updates.length; i += 400) {
    const batch = db.batch();
    for (const u of updates.slice(i, i + 400)) batch.update(u.ref, u.data);
    await batch.commit();
  }
}

async function migrateCampaigns() {
  const snap = await getAdminDb().collection('campaigns').get();
  const updates = snap.docs.flatMap((doc) => {
    const data: Record<string, unknown> = {};
    if (!doc.get('status')) data.status = 'active';
    if (!doc.get('sandbox')) data.sandbox = { id: null, state: 'none', lock: null };
    return Object.keys(data).length ? [{ ref: doc.ref, data }] : [];
  });
  await commitAll(updates);
  console.log(`✓ campaigns: ${updates.length} of ${snap.size} updated`);
}

async function migrateTasks() {
  const db = getAdminDb();
  const snap = await db.collectionGroup('tasks').get();
  const planCampaign = new Map<string, string | null>();

  const updates: { ref: DocumentReference; data: Record<string, unknown> }[] = [];
  for (const doc of snap.docs) {
    const d = doc.data();
    const data: Record<string, unknown> = {};
    if (!d.agentType && d.agentId) data.agentType = d.agentId;
    if (d.campaignId === undefined) {
      const uid = doc.ref.parent.parent!.id;
      const key = `${uid}/${d.planId}`;
      if (!planCampaign.has(key)) {
        const plan = d.planId ? await db.collection('users').doc(uid).collection('plans').doc(d.planId).get() : null;
        planCampaign.set(key, plan?.get('campaignId') ?? null);
      }
      data.campaignId = planCampaign.get(key) ?? null;
    }
    const defaults: Record<string, unknown> = {
      browsing: 'auto',
      notes: [],
      artifactIds: [],
      draftIds: [],
      researchIds: [],
      summary: null,
      currentStep: null,
      waitingFor: null,
      startedAt: null,
      sandboxId: null,
      dispatchCount: 0,
      runCount: 0,
      repeat: null,
      nextRunAt: null,
    };
    for (const [field, value] of Object.entries(defaults)) if (d[field] === undefined) data[field] = value;
    if (!(d.scheduledAt instanceof Timestamp)) data.scheduledAt = d.createdAt instanceof Timestamp ? d.createdAt : FieldValue.serverTimestamp();
    if (Object.keys(data).length) updates.push({ ref: doc.ref, data });
  }
  await commitAll(updates);
  console.log(`✓ tasks: ${updates.length} of ${snap.size} updated`);
}

async function migrateTaskRuns() {
  const db = getAdminDb();
  const snap = await db.collectionGroup('taskRuns').get();
  const taskCache = new Map<string, FirebaseFirestore.DocumentSnapshot>();
  const updates: { ref: DocumentReference; data: Record<string, unknown> }[] = [];
  for (const doc of snap.docs) {
    const d = doc.data();
    const data: Record<string, unknown> = {};
    if (d.campaignId === undefined || d.agentType === undefined || d.title === undefined) {
      const taskRef = doc.ref.parent.parent!.collection('tasks').doc(d.taskId);
      if (!taskCache.has(taskRef.path)) taskCache.set(taskRef.path, await taskRef.get());
      const task = taskCache.get(taskRef.path)!;
      if (d.campaignId === undefined) data.campaignId = task.get('campaignId') ?? null;
      if (d.agentType === undefined) data.agentType = task.get('agentType') ?? task.get('agentId') ?? null;
      if (d.title === undefined) data.title = task.get('title') ?? '';
    }
    const defaults: Record<string, unknown> = { summary: null, data: null, sources: [], artifactIds: [], draftIds: [], researchIds: [] };
    for (const [field, value] of Object.entries(defaults)) if (d[field] === undefined) data[field] = value;
    if (Object.keys(data).length) updates.push({ ref: doc.ref, data });
  }
  await commitAll(updates);
  console.log(`✓ task runs: ${updates.length} of ${snap.size} updated`);
}

async function main() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId || !process.env.FIREBASE_CLIENT_EMAIL || !process.env.FIREBASE_PRIVATE_KEY) {
    throw new Error('Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY in .env.');
  }
  console.log(`Applying database changes to Firebase project "${projectId}"…`);
  await ensureIndexes(projectId);
  await migrateCampaigns();
  await migrateTasks();
  await migrateTaskRuns();
  console.log('Done.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
