import sharp from 'sharp';
import { AuthError } from '../auth/auth.types.js';

export const MAX_UPLOAD = 5 * 1024 * 1024;
const supported = new Map([
  ['image/jpeg', 'jpeg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);
// Bound expensive decodes independently of HTTP/DB pool capacity.
let processing = 0;
export async function prepareImage(input: unknown, type: string) {
  if (
    !Buffer.isBuffer(input) ||
    !input.length ||
    input.length > MAX_UPLOAD ||
    !supported.has(type)
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  if (processing >= 2) throw new AuthError(503, 'MEDIA_BUSY');
  processing++;
  try {
    const pipeline = sharp(input, {
      limitInputPixels: 16000000,
      failOn: 'warning',
    });
    const metadata = await pipeline.metadata();
    if (metadata.format !== supported.get(type) || (metadata.pages ?? 1) !== 1)
      throw new Error('Unsupported image');
    const { data, info } = await pipeline
      .rotate()
      .resize({
        width: 2400,
        height: 2400,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .timeout({ seconds: 5 })
      .toBuffer({ resolveWithObject: true });
    if (data.length > MAX_UPLOAD) throw new Error('Preview too large');
    return {
      original: input,
      type,
      preview: data,
      width: info.width,
      height: info.height,
    };
  } catch {
    throw new AuthError(400, 'INVALID_REQUEST');
  } finally {
    processing--;
  }
}
