import 'server-only';
import { Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { killComputer } from '@/lib/sandbox/computer';
import { cancelPlan } from '@/lib/orchestration/service';
import { ACTIVE_PLAN_STATUSES } from '@/lib/orchestration/types';
import { campaignChatsRef } from '@/lib/agent-chats';

// Settings → Campaigns: changing and deleting campaigns.

export type CampaignPatch = { name?: string; icon?: { type: 'preset'; key: string } | { type: 'upload'; dataUrl: string }; officeId?: string };

export async function updateCampaign(uid: string, campaignId: string, patch: CampaignPatch): Promise<boolean> {
  const ref = getAdminDb().collection('campaigns').doc(campaignId);
  const doc = await ref.get();
  if (!doc.exists || doc.get('ownerId') !== uid) return false;
  await ref.update({ ...patch, updatedAt: Timestamp.now() });
  return true;
}

async function deleteRefs(refs: DocumentReference[]) {
  const db = getAdminDb();
  for (let i = 0; i < refs.length; i += 400) {
    const batch = db.batch();
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
}

/**
 * Deletes a campaign and everything that belongs to it: its running plans are cancelled, scheduled
 * posts stop (their jobs find nothing to publish), its browser and profile are removed, and its posts, plans, tasks
 * (with their runs and events), drafts, research, artifacts, analytics records, files and its chats
 * with the agents are deleted.
 */
export async function deleteCampaignData(uid: string, campaignId: string): Promise<void> {
  const db = getAdminDb();
  const user = db.collection('users').doc(uid);

  const plans = await user.collection('plans').where('campaignId', '==', campaignId).get();
  for (const p of plans.docs) {
    if (ACTIVE_PLAN_STATUSES.includes(p.get('status'))) await cancelPlan(uid, p.id).catch(() => {});
  }
  await killComputer(campaignId).catch(() => {});

  // Deleting a scheduled post is enough: its publish job finds nothing to claim and does nothing.
  const posts = await db.collection('posts').where('campaignId', '==', campaignId).get();
  await deleteRefs(posts.docs.filter((p) => p.get('ownerId') === uid).map((p) => p.ref));

  // The campaign's chats with its agents.
  await db.recursiveDelete(campaignChatsRef(uid, campaignId)).catch((e) => console.error(`Deleting chats of campaign ${campaignId} failed:`, e));

  const tasks = await user.collection('tasks').where('campaignId', '==', campaignId).get();
  const taskIds = tasks.docs.map((t) => t.id);
  const related: DocumentReference[] = [];
  for (const col of ['taskRuns', 'taskEvents', 'taskRunStates']) {
    for (let i = 0; i < taskIds.length; i += 30) {
      const snap = await user.collection(col).where('taskId', 'in', taskIds.slice(i, i + 30)).get();
      related.push(...snap.docs.map((d) => d.ref));
    }
  }
  const byCampaign: DocumentReference[] = [];
  for (const col of ['drafts', 'research', 'artifacts', 'analyticsPosts', 'videoProjects', 'driveFiles']) {
    const snap = await user.collection(col).where('campaignId', '==', campaignId).get();
    byCampaign.push(...snap.docs.map((d) => d.ref));
  }
  await deleteRefs([...related, ...tasks.docs.map((t) => t.ref), ...plans.docs.map((p) => p.ref), ...byCampaign]);

  // The campaign document, with its files subcollection.
  await db.recursiveDelete(db.collection('campaigns').doc(campaignId));
}
