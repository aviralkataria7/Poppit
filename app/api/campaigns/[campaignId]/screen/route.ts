import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getAdminDb } from '@/lib/firebase-admin';
import { browserProvider } from '@/lib/sandbox/computer';
import { captureScreen, sendInput } from '@/lib/sandbox/live-view';
import { currentLockHolder } from '@/lib/sandbox/lock';

// The live screen of the campaign's local Chrome (the Computer tab and "Login now").
//   GET  ?tab=<agent tab key>&wake=1   a screenshot (JPEG data URL) of that tab, with its size
//   POST { tab, input }                the user's click, scroll or typing; only while the user holds
//                                      the computer ("Login now"), so they never fight an agent
// Owner only. Screens can show logged-in pages, so nothing here is cached.

export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' };
const tabKey = z.string().regex(/^[a-z]+-[A-Za-z0-9]{1,64}$/).nullable().optional();

async function ownedOpenCampaign(uid: string, campaignId: string) {
  const doc = await getAdminDb().collection('campaigns').doc(campaignId).get();
  if (!doc.exists || doc.get('ownerId') !== uid) return null;
  return doc;
}

export async function GET(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/screen'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  const campaign = await ownedOpenCampaign(user.uid, campaignId);
  if (!campaign) return Response.json({ error: 'Campaign not found.' }, { status: 404 });
  if (browserProvider() !== 'local') return Response.json({ error: 'The live screen is for the local browser.' }, { status: 409 });

  const params = new URL(request.url).searchParams;
  const tab = tabKey.safeParse(params.get('tab'));
  const wake = params.get('wake') === '1' && campaign.get('status') !== 'ended';
  try {
    const screen = await captureScreen(campaignId, { tab: tab.success ? tab.data : null, wake });
    return Response.json(screen ? { asleep: false, ...screen } : { asleep: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(`Capturing the screen for campaign ${campaignId} failed:`, error);
    return Response.json({ error: 'Could not show the browser right now.' }, { status: 502, headers: NO_STORE });
  }
}

const inputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('click'), x: z.number().min(0).max(10000), y: z.number().min(0).max(10000) }),
  z.object({ type: z.literal('scroll'), x: z.number().min(0).max(10000), y: z.number().min(0).max(10000), deltaY: z.number().min(-5000).max(5000) }),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(500) }),
  z.object({ type: z.literal('key'), key: z.enum(['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete']) }),
]);

export async function POST(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/screen'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  if (!(await ownedOpenCampaign(user.uid, campaignId))) return Response.json({ error: 'Campaign not found.' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const input = inputSchema.safeParse(body?.input);
  const tab = tabKey.safeParse(body?.tab);
  if (!input.success || !tab.success) return Response.json({ error: 'Invalid input.' }, { status: 400 });

  // Only while the user holds the computer (after "Login now"), never over an agent's work.
  const holder = await currentLockHolder(campaignId);
  if (holder?.kind !== 'user') return Response.json({ error: 'Press “Login now” to take over the browser first.' }, { status: 409 });
  try {
    await sendInput(campaignId, tab.data ?? null, input.data);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Could not send that to the browser.' }, { status: 502 });
  }
}
