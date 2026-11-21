import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { getAiDraft } from '@/lib/posts/store';
import { getPostingAccounts } from '@/lib/integrations/store';
import { POST_PLATFORMS, type PostPlatform } from '@/lib/posts/types';
import { PostComposer, type ComposerInitial } from '@/components/posts/post-composer';

export const metadata: Metadata = { title: 'Create post · Poppit' };

/** Opens empty, or prefilled from an AI draft (?draft=…) so it can be reviewed and scheduled. */
export default async function NewPostPage({ searchParams }: { searchParams: Promise<{ draft?: string; media?: string | string[] }> }) {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const { draft: draftId, media: mediaParam } = await searchParams;
  // Started from the media library: those files, as the post's media.
  const fromLibrary = ([] as string[])
    .concat(mediaParam ?? [])
    .filter((u) => /^https:\/\//.test(u))
    .slice(0, 10)
    .map((url, i) => ({
      url,
      fileId: null,
      name: `media-${i + 1}`,
      kind: (/\.(mp4|mov|webm|m4v)(\?|$)/i.test(url) ? 'video' : 'image') as 'video' | 'image',
      width: null,
      height: null,
      source: 'upload' as const,
      originalUrl: null,
      transformation: null,
    }));
  const [draft, connection] = await Promise.all([draftId && /^[A-Za-z0-9]{1,64}$/.test(draftId) ? getAiDraft(user.uid, draftId) : null, getPostingAccounts(user.uid)]);
  const initial: ComposerInitial | undefined = draft
    ? {
        title: draft.title,
        caption: draft.body,
        hashtags: draft.hashtags,
        platforms: (POST_PLATFORMS as readonly string[]).includes(draft.platform) ? [draft.platform as PostPlatform] : ['instagram'],
        media: draft.imageUrls.map((url, i) => ({
          url,
          fileId: null,
          name: `${draft.title || 'ai-media'}-${i + 1}`,
          // The Video Editor's drafts hold an MP4; everything else is an image.
          kind: /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url) ? ('video' as const) : ('image' as const),
          width: null,
          height: null,
          source: 'agent' as const,
          originalUrl: null,
          transformation: null,
        })),
        draftId: draft.id,
      }
    : fromLibrary.length
      ? { title: '', caption: '', hashtags: [], platforms: ['instagram'], media: fromLibrary, draftId: null }
      : undefined;

  return <PostComposer key={draft?.id ?? 'new'} account={campaign.name} connection={connection} initial={initial} />;
}
