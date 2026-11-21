import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listCampaignAiDrafts, listCampaignPosts } from '@/lib/posts/store';
import { listRecentPlans } from '@/lib/orchestration/store';

// GET /api/search?q= — searches the open campaign: posts, AI drafts, and the AI team's plans and
// tasks. Pages and agents are matched in the browser. Case-insensitive; every word must match.

export const runtime = 'nodejs';

type Hit = { kind: 'post' | 'draft' | 'task' | 'plan'; id: string; title: string; detail: string; href: string; platform?: string; image?: string | null };

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
const matches = (text: string, terms: string[]) => {
  const t = text.toLowerCase();
  return terms.every((w) => t.includes(w));
};
const snippet = (text: string, terms: string[]) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  const at = Math.max(0, flat.toLowerCase().indexOf(terms[0] ?? '') - 30);
  return (at > 0 ? '…' : '') + flat.slice(at, at + 110);
};

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100);
  const terms = words(q);
  if (!terms.length) return Response.json({ hits: [] });
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) return Response.json({ hits: [] });

  const [posts, drafts, plans] = await Promise.all([listCampaignPosts(user.uid, campaign.id), listCampaignAiDrafts(user.uid, campaign.id), listRecentPlans(user.uid, 30, campaign.id)]);
  const hits: Hit[] = [];
  for (const p of posts) {
    const text = `${p.title} ${p.caption} ${p.hashtags.join(' ')}`;
    if (matches(text, terms)) hits.push({ kind: 'post', id: p.id, title: p.title || 'Untitled post', detail: `${p.status} · ${snippet(p.caption || p.title, terms)}`, href: p.status === 'draft' || p.status === 'scheduled' || p.status === 'failed' ? `/dashboard/posts/${p.id}/edit` : '/dashboard/posts', platform: p.platforms[0], image: p.media[0]?.url ?? null });
  }
  for (const d of drafts) {
    if (matches(`${d.title} ${d.body} ${d.hashtags.join(' ')}`, terms)) hits.push({ kind: 'draft', id: d.id, title: d.title || 'AI draft', detail: snippet(d.body, terms), href: `/dashboard/posts/new?draft=${d.id}`, platform: d.platform, image: d.imageUrls[0] ?? null });
  }
  for (const plan of plans.filter((p) => p.campaignId === campaign.id)) {
    if (matches(plan.goal, terms)) hits.push({ kind: 'plan', id: plan.id, title: plan.goal, detail: `Plan · ${plan.status} · ${plan.tasks.length} tasks`, href: '/dashboard/agent' });
    for (const t of plan.tasks) {
      if (matches(`${t.title} ${t.output ?? ''}`, terms)) hits.push({ kind: 'task', id: t.id, title: t.title, detail: `${t.agentType} · ${t.status}${t.output ? ` · ${snippet(t.output, terms)}` : ''}`, href: `/dashboard/agent?agent=${t.agentType}` });
    }
  }
  return Response.json({ hits: hits.slice(0, 30) }, { headers: { 'Cache-Control': 'no-store' } });
}
