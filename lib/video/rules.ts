// The creative rules every Poppit video follows, shared by the Video Editor agent and the Video
// Studio's storyboard writer. Adapted from the /brag recipe (MIT, Shunit Haviv Hakimi).

export const VIDEO_SCENE_GUIDE =
  'Scene types: hook (big opening line), image (the product: image_url), clip (a piece of the user\'s own video: video_url, optional headline over it), features (2–3 cards, "Title: short line"), stat (a number that counts up, with its label), outro (headline + call to action; the logo is added automatically). Story: hook → reveal → 2–3 sharp highlights → punchline/outro.';

export const VIDEO_RULES = `Creative rules (they make or break the video):
- The first scene is the hook: one bold line, readable in a second. It decides whether people keep watching.
- Specific, never generic: use the brand's own product, claims and words. Banned: "streamline your workflow", "take it to the next level", "revolutionize", "unlock".
- Readable: max ~6 words per headline in vertical; a short label needs ~1 s on screen, a sentence ~0.3 s per word. Durations add up to 15–25 s.
- Show the real thing: at least one image or clip scene with the actual product or brand visual, no abstract filler.
- Only real claims: numbers in stat scenes must come from the brand profile, the brief or research. If there's no real number, don't use a stat scene.
- Never put secrets, emails, customer names or private data on screen.`;
