import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { connectAiKey, disconnectAiKey, getAiKeyConnection, isAiProvider } from '@/lib/integrations/ai-keys';

// GET    /api/integrations/:provider            whether the user connected their own key (last 4 only)
// POST   /api/integrations/:provider { apiKey }  checks the key with the provider, then saves it encrypted
// DELETE /api/integrations/:provider            removes it
// :provider is gemini or openai.

export const runtime = 'nodejs';

export async function GET(_request: Request, ctx: RouteContext<'/api/integrations/[provider]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { provider } = await ctx.params;
  if (!isAiProvider(provider)) return Response.json({ error: 'Unknown provider.' }, { status: 404 });
  return Response.json(await getAiKeyConnection(user.uid, provider));
}

export async function POST(request: Request, ctx: RouteContext<'/api/integrations/[provider]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { provider } = await ctx.params;
  if (!isAiProvider(provider)) return Response.json({ error: 'Unknown provider.' }, { status: 404 });
  const parsed = z.object({ apiKey: z.string().min(1).max(400) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Paste your API key.' }, { status: 400 });
  try {
    return Response.json(await connectAiKey(user.uid, provider, parsed.data.apiKey));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Could not connect the key.' }, { status: 400 });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<'/api/integrations/[provider]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { provider } = await ctx.params;
  if (!isAiProvider(provider)) return Response.json({ error: 'Unknown provider.' }, { status: 404 });
  await disconnectAiKey(user.uid, provider);
  return Response.json({ connected: false, keyLast4: null, connectedAt: null });
}
