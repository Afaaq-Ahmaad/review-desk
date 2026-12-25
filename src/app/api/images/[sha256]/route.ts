import { database } from '@/server/database';

/** The address contains the hash of the content, so a browser may keep an image for ever. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ sha256: string }> },
): Promise<Response> {
  const { sha256 } = await params;
  const etag = `"${sha256}"`;
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304 });

  const [image] = await database().query<{ media_type: string; bytes: Uint8Array<ArrayBuffer> }>(
    'select media_type, bytes from images where sha256 = $1',
    [sha256],
  );
  if (!image) return new Response('There is no such image.', { status: 404 });
  return new Response(image.bytes, {
    headers: {
      'content-type': image.media_type,
      'cache-control': 'private, max-age=31536000, immutable',
      etag,
      'x-content-type-options': 'nosniff',
    },
  });
}
