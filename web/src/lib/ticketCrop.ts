import { TICKET_WIDTH as W, TICKET_HEIGHT as H, TICKET_MAX_BYTES } from "@shared";
import { tr } from "../i18n";

export type Point = { x: number; y: number };
export type Crop = Point & { zoom: number };
export const home: Crop = { x: 0, y: 0, zoom: 1 };
export const maxZoom = 6;
type Size = { width: number; height: number };
const clamp = (v: number, max: number) => Math.min(max, Math.max(-max, v));

// Position in ticket pixels relative to the centre, independent of device scale.
export function cropFrame(size: Size, crop: Crop) {
  const zoom = Math.max(1, Math.min(maxZoom, crop.zoom));
  const scale = Math.max(W / size.width, H / size.height) * zoom;
  const width = Math.max(W, size.width * scale),
    height = Math.max(H, size.height * scale);
  const dx = (width - W) / 2,
    dy = (height - H) / 2;
  const x = clamp(crop.x, dx),
    y = clamp(crop.y, dy);
  return { crop: { zoom, x, y }, left: x - dx, top: y - dy, width, height };
}
// Keep the same source pixel under a wheel cursor or the moving pinch centre.
export function transformCrop(
  size: Size,
  previous: Crop,
  zoom: number,
  from: Point = home,
  to: Point = from,
) {
  const next = Math.max(1, Math.min(maxZoom, zoom)),
    factor = next / previous.zoom;
  return cropFrame(size, {
    zoom: next,
    x: to.x + (previous.x - from.x) * factor,
    y: to.y + (previous.y - from.y) * factor,
  }).crop;
}

export function paintCrop(ctx: CanvasRenderingContext2D, image: HTMLImageElement, crop: Crop) {
  const { left, top, width, height } = cropFrame(image, crop);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, left, top, width, height);
}

export async function exportCrop(image: HTMLImageElement, crop: Crop) {
  const canvas = document.createElement("canvas");
  canvas.width = W * 2;
  canvas.height = H * 2;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.scale(2, 2);
    paintCrop(ctx, image, crop);
    for (const quality of [0.91, 0.82, 0.7, 0.55, 0.4]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob?.type === "image/jpeg" && blob.size <= TICKET_MAX_BYTES) return blob;
    }
  }
  throw new Error(
    tr(
      "无法导出 768 KiB 以内的头图，请换一张图片。",
      "Unable to export a crop under 768 KiB. Choose another image.",
    ),
  );
}

export async function decodeImage(blob: Blob) {
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function currentHeader() {
  const res = await fetch("/api/ticket-header", { cache: "no-store", signal: AbortSignal.timeout(6000) });
  if (res.status === 204) return;
  if (!res.ok || res.headers.get("content-type") !== "image/jpeg") throw new Error();
  return decodeImage(await res.blob());
}
