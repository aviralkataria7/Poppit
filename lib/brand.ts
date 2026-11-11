// A campaign's brand profile (Settings → Brand): what every agent should know about the brand,
// so the user doesn't repeat it in each request. Stored on campaigns/{id}.brand. Shared by the
// server and the settings form, so no server code here.

export const BRAND_FIELDS = [
  { key: 'about', label: 'What the brand does', hint: 'One or two sentences: the business, what it sells, where.', max: 600, rows: 3, placeholder: 'Oat Co is a neighbourhood café in Bandra serving oat-milk coffee and fresh bakes.' },
  { key: 'audience', label: 'Audience', hint: 'Who you are talking to.', max: 500, rows: 2, placeholder: 'Young professionals and students nearby, 20–35, into specialty coffee and slow mornings.' },
  { key: 'voice', label: 'Voice and tone', hint: 'How posts should sound.', max: 400, rows: 2, placeholder: 'Warm, playful, never salesy. Short sentences. Light emoji.' },
  { key: 'offers', label: 'Products and offers', hint: 'What to promote, prices, current deals.', max: 800, rows: 3, placeholder: 'Oat latte ₹220, cold brew ₹250, weekend brunch. Launch week: 20% off oat lattes.' },
  { key: 'links', label: 'Links and handles', hint: 'Website, booking or order links, social handles.', max: 500, rows: 2, placeholder: 'oatco.in · Instagram @oatco · order on Swiggy' },
  { key: 'dos', label: 'Always', hint: 'Things every post should do.', max: 500, rows: 2, placeholder: 'Mention we are 100% plant-based. End with a question.' },
  { key: 'donts', label: 'Never', hint: 'Things to avoid.', max: 500, rows: 2, placeholder: 'No competitor names. No health claims.' },
  { key: 'hashtags', label: 'Hashtags to use', hint: 'Branded or local tags.', max: 300, rows: 1, placeholder: '#OatCo #BandraCafe' },
  { key: 'competitors', label: 'Competitors and inspiration', hint: 'Accounts the Research Agent can look at.', max: 400, rows: 2, placeholder: '@bluetokaicoffee, @subko.coffee' },
] as const;

export type BrandKey = (typeof BRAND_FIELDS)[number]['key'];
export type Brand = Partial<Record<BrandKey, string>>;

/** The brand as a block for agent instructions, or '' when nothing is filled in. */
export function brandBlock(brand: Brand | null | undefined): string {
  if (!brand) return '';
  const lines = BRAND_FIELDS.filter((f) => brand[f.key]?.trim()).map((f) => `- ${f.label}: ${brand[f.key]!.trim().replace(/\s+/g, ' ')}`);
  if (!lines.length) return '';
  return `# The brand (from the user's brand profile; follow it unless the user says otherwise)
${lines.join('\n')}`;
}
