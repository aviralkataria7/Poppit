import { getOfficeSceneAsset } from '@/lib/office-scene';

// Serves a background or character frame decoded from office-studio/{name}.json.
// URLs carry a ?v= version from the bundle's mtime, so responses can be cached forever.
export async function GET(_req: Request, ctx: { params: Promise<{ name: string; asset: string }> }) {
  const { name, asset } = await ctx.params;
  const found = await getOfficeSceneAsset(decodeURIComponent(name), asset);
  if (!found) return new Response('Not found', { status: 404 });

  return new Response(new Uint8Array(found.body), {
    headers: {
      'Content-Type': found.type,
      'Content-Length': String(found.body.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
