import { tr } from "../i18n";
import { type Item, api } from "../lib/storage";
import { decodeImage } from "../lib/ticketCrop";
import { supported, type Format } from "./engine";
import { destination, picked, upload } from "../lib/upload";
import { parentPrefix } from "@shared";

export const studioImage = (item: Item) =>
  item.category === "media" && !item.is_folder && item.content_type?.startsWith("image/");
export async function imageBlob(blob: Blob) {
  if (!supported(blob.type) || blob.size > 32 * 1024 * 1024)
    throw Error(
      tr("仅支持 32 MiB 内的静态 JPEG、PNG 和 WebP。", "Choose a static JPEG, PNG or WebP up to 32 MiB."),
    );
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const str = (i: number, n: number) => String.fromCharCode(...bytes.subarray(i, i + n));
  const png = blob.type === "image/png",
    webp = blob.type === "image/webp";
  if (
    png
      ? str(1, 3) !== "PNG"
      : webp
        ? str(0, 4) !== "RIFF" || str(8, 4) !== "WEBP"
        : bytes[0] !== 255 || bytes[1] !== 216
  )
    throw Error(tr("文件格式与内容不一致。", "Image does not match its declared format."));
  if (png || webp) {
    for (let i = png ? 8 : 12; i + 8 <= bytes.length;) {
      const tag = str(i + (png ? 4 : 0), 4);
      if (tag === "ANIM" || tag === "acTL" || tag === "ANMF" || (tag === "VP8X" && bytes[i + 8] & 2))
        throw Error(tr("动图仅支持查看，已保护原文件。", "Animated images are view-only."));
      if (tag === "IDAT") break;
      const length = view.getUint32(i, !png);
      i += length + (png ? 12 : 8 + (length % 2));
    }
  }
  const im = await decodeImage(blob);
  if (im.width * im.height > 48000000)
    throw Error(tr("原图超过 4800 万像素，请先缩小。", "Input exceeds 48 MP. Resize it first."));
  return im;
}
export async function loadOriginal(item: Item, signal: AbortSignal) {
  if (!studioImage(item) || !item.etag || !supported(item.content_type) || item.size > 32 * 1024 * 1024)
    throw Error(
      tr("仅支持 32 MiB 内的静态 JPEG、PNG 和 WebP。", "Use a static JPEG, PNG or WebP up to 32 MiB."),
    );
  const res = await fetch(versionURL(item), { signal, cache: "no-store" });
  if (!res.ok || res.headers.get("etag") !== '"' + item.etag + '"')
    throw Error(tr("原图已更改，请刷新后重新打开。", "Source changed. Refresh and reopen."));
  return imageBlob(await res.blob());
}
export function versionURL(item: Item) {
  return item.path + "?v=" + encodeURIComponent(item.etag || "");
}
export type Revision = { id: string; bytes: number; deleted_at: number };
export function studioURL(item: Item) {
  return "objects/studio?" + new URLSearchParams({ key: item.key });
}
export async function replace(item: Item, body: Blob | string) {
  const restore = typeof body === "string";
  return api<{ item: Pick<Item, "etag" | "size" | "updated_at"> }>(studioURL(item), {
    method: restore ? "POST" : "PUT",
    headers: {
      "If-Match": '"' + item.etag + '"',
      "X-Confirm-Replace": "1",
      "Content-Type": restore ? "application/json" : body.type,
    },
    body: restore ? JSON.stringify({ version: body }) : body,
  });
}
export async function saveCopy(
  item: Item,
  blob: Blob,
  name: string,
  cache: Map<string, Set<string>>,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const file = new File([blob], name, { type: blob.type });
  const key = await destination(
    picked(file),
    { prefix: parentPrefix(item.key), category: "media" },
    cache,
    signal,
  );
  await upload(file, key, signal, (_phase, n) => progress(n));
  return {
    ...item,
    key,
    name: key.slice(key.lastIndexOf("/") + 1),
    path:
      item.path.slice(0, item.path.lastIndexOf("/") + 1) +
      encodeURIComponent(key.slice(key.lastIndexOf("/") + 1)),
    content_type: blob.type as Format,
    size: blob.size,
    starred: 0,
  };
}
