/**
 * Reads the body, giving up (and returning null) as soon as it passes `limit`
 * bytes, so an oversized upload is never held in memory whole.
 */
export async function readBytes(
  request: Request,
  limit: number,
): Promise<Buffer<ArrayBuffer> | null> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The body as UTF-8 text, or null when it passes `limit` bytes. */
export async function readBody(
  request: Request,
  limit: number,
): Promise<string | null> {
  return (await readBytes(request, limit))?.toString("utf8") ?? null;
}
