import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { getAiDraft } from '@/lib/posts/store';
import { POST_PLATFORMS, type PostPlatform } from '@/lib/posts/types';
import { PostComposer, type ComposerInitial } from '@/components/posts/post-composer';

export const metadata: Metadata = { title: 'Create post · Poppit' };

/** Opens empty, or prefilled from an AI draft (?draft=…) so it can be reviewed and scheduled. */
export default async function NewPostPage({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const { draft: draftId } = await searchParams;
  const draft = draftId && /^[A-Za-z0-9]{1,64}$/.test(draftId) ? await getAiDraft(user.uid, draftId) : null;
  const initial: ComposerInitial | undefined = draft
    ? {
        title: draft.title,
        caption: draft.body,
        hashtags: draft.hashtags,
        platforms: (POST_PLATFORMS as readonly string[]).includes(draft.platform) ? [draft.platform as PostPlatform] : ['instagram'],
        media: draft.imageUrls.map((url, i) => ({
          url,
          fileId: null,
          name: `${draft.title || 'ai-image'}-${i + 1}`,
          width: null,
          height: null,
          source: 'agent' as const,
          originalUrl: null,
          transformation: null,
        })),
        draftId: draft.id,
      }
    : undefined;

  return <PostComposer key={draft?.id ?? 'new'} account={campaign.name} initial={initial} />;
}
