import { TICKET_WIDTH, TICKET_HEIGHT, TICKET_MAX_BYTES } from "../../../shared/src/setup";
import { Storage, StorageError } from "./core";

// Accept only the browser's flattened JPEG export. Walk length-prefixed segments
// instead of interpreting arbitrary APP/EXIF bytes as a frame header.
function validCrop(bytes: Uint8Array) {
  const end = bytes.length - 2;
  if (end < 64 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[end] !== 255 || bytes[end + 1] !== 217)
    return false;
  const u16 = (i: number) => bytes[i] * 256 + bytes[i + 1];
  let frame = false,
    quant = false,
    huffman = false;
  for (let i = 2; i + 4 < end;) {
    if (bytes[i] !== 255) return false;
    const marker = bytes[i + 1],
      size = u16(i + 2);
    if (size < 2 || i + 2 + size >= end) return false;
    if (marker === 0xc0 || marker === 0xc2) {
      if (
        frame ||
        size !== 17 ||
        bytes[i + 4] !== 8 ||
        u16(i + 5) !== 2 * TICKET_HEIGHT ||
        u16(i + 7) !== 2 * TICKET_WIDTH ||
        bytes[i + 9] !== 3
      )
        return false;
      frame = true;
    } else if (marker === 0xdb) quant = size >= 67;
    else if (marker === 0xc4) huffman = size >= 19;
    else if (marker === 0xda) return frame && quant && huffman && size >= 8;
    else if (marker !== 0xdd && marker !== 0xfe && (marker < 0xe0 || marker > 0xef)) return false;
    i += size + 2;
  }
  return false;
}

const headerKey = (s: Storage) => s.zones.system + "brand/ticket.jpg";
async function currentSource(s: Storage, key: string, etag: string) {
  if (s.file(key) !== "media" || !etag) return false;
  const row = await s.db
    .prepare("SELECT content_type FROM objects WHERE key=? AND category='media' AND is_folder=0 AND etag=?")
    .bind(key, etag)
    .first<{ content_type: string }>();
  return !!row && /^image\/(jpeg|webp|png)$/.test(row.content_type) && (await s.head(key))?.etag === etag;
}
export async function saveHeader(
  s: Storage,
  bytes: Uint8Array,
  type: string | undefined,
  source?: string,
  etag?: string,
) {
  if (bytes.length > TICKET_MAX_BYTES) throw new StorageError(413, "header_size", "裁剪结果超过 768 KiB。");
  if (type !== "image/jpeg" || !validCrop(bytes))
    throw new StorageError(400, "header_image", "请重新选择图片并裁剪。");
  await s.lock("objects", async () => {
    const metadata: Record<string, string> = {};
    if (source !== undefined || etag !== undefined) {
      if (!source || !etag || !(await currentSource(s, source, etag)))
        throw new StorageError(409, "header_source", "原图已更改，请从图床重新选择。");
      metadata.source = btoa(String.fromCharCode(...new TextEncoder().encode(source)));
      metadata.etag = etag;
    }
    // Bytes and provenance are replaced together. No abandoned crops on reset.
    await s.put(headerKey(s), bytes, "image/jpeg", metadata);
  });
}
export async function readHeader(s: Storage) {
  const obj = await s.get(headerKey(s));
  if (!obj || obj.size > TICKET_MAX_BYTES || obj.httpMetadata?.contentType !== "image/jpeg") return null;
  const { source, etag } = obj.customMetadata ?? {};
  if (source) {
    const key = new TextDecoder().decode(Uint8Array.from(atob(source), (ch) => ch.charCodeAt(0)));
    if (!(await currentSource(s, key, etag))) return null;
  }
  return obj.body;
}
export const resetHeader = (s: Storage) => s.lock("objects", () => s.remove([headerKey(s)]));
