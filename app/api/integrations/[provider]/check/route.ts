import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getAiKeyStatus, isAiProvider } from '@/lib/integrations/ai-keys';
import { checkAiKey } from '@/lib/integrations/ai-key-check';

// POST /api/integrations/:provider/check { what: ['text'] | ['text', 'images'] } — tests what the
// user's key can do (writing, images) and returns the key's status with the results.

export const runtime = 'nodejs';
export const maxDuration = 90;

export async function POST(request: Request, ctx: RouteContext<'/api/integrations/[provider]/check'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { provider } = await ctx.params;
  if (!isAiProvider(provider)) return Response.json({ error: 'Unknown provider.' }, { status: 404 });
  const parsed = z.object({ what: z.array(z.enum(['text', 'images'])).min(1).max(2) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  try {
    await checkAiKey(user.uid, provider, parsed.data.what);
    return Response.json(await getAiKeyStatus(user.uid, provider));
  } catch (error) {
    // Only our own, user-facing message; anything else goes to the log.
    if (error instanceof Error && error.message === 'Connect a key first.') return Response.json({ error: error.message }, { status: 400 });
    console.error(`Checking the ${provider} key failed:`, error);
    return Response.json({ error: 'The check couldn’t run. Please try again.' }, { status: 500 });
  }
}
