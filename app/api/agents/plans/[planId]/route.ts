import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { saveChatMessage } from '@/lib/agent-chats';
import { approvePlan, cancelPlan, deletePlan } from '@/lib/orchestration/service';
import { getPlan } from '@/lib/orchestration/store';
import { MASTER_ID } from '@/lib/orchestration/types';

// POST /api/agents/plans/:planId { action: "approve" | "cancel" } — the task board's buttons.
// Same rules as when the Master Agent does it from chat. A note goes into the Master Agent chat so
// the conversation (and the Master Agent) knows what the user decided.
//
// DELETE /api/agents/plans/:planId — deletes a finished, failed or cancelled plan and everything
// stored for it (tasks, results, activity, artifacts, drafts, research), to free up space.

export const runtime = 'nodejs';

const bodySchema = z.object({ action: z.enum(['approve', 'cancel']) });

export async function POST(request: Request, ctx: RouteContext<'/api/agents/plans/[planId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

  const { planId } = await ctx.params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !/^[A-Za-z0-9]{1,64}$/.test(planId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });

  try {
    const plan = await getPlan(user.uid, planId);
    if (!plan) return Response.json({ error: 'Plan not found.' }, { status: 404 });

    const { action } = parsed.data;
    const result = action === 'approve' ? await approvePlan(user.uid, planId) : await cancelPlan(user.uid, planId);
    if (!result.ok) return Response.json({ error: result.error }, { status: 409 });

    await saveChatMessage(user.uid, plan.campaignId, MASTER_ID, {
      from: 'user',
      kind: 'note',
      planId,
      text: action === 'approve' ? `Approved the plan "${plan.goal}".` : `Cancelled the plan "${plan.goal}".`,
    });
    return Response.json({ ok: true, message: result.message });
  } catch (error) {
    console.error(`Plan action on ${planId} failed:`, error);
    return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<'/api/agents/plans/[planId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { planId } = await ctx.params;
  if (!/^[A-Za-z0-9]{1,64}$/.test(planId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });

  try {
    const result = await deletePlan(user.uid, planId);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.error === 'Plan not found.' ? 404 : 409 });
    return Response.json({ ok: true, message: result.message });
  } catch (error) {
    console.error(`Deleting plan ${planId} failed:`, error);
    return Response.json({ error: 'Could not delete the plan. Please try again.' }, { status: 500 });
  }
}
