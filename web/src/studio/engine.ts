// Layout uses fractional image coordinates, inspired by ACKS Watermarker.
// See licenses/ACKS-Watermarker.txt. No external image or font service.
export type Point = { x: number; y: number };
export type Box = Point & { w: number; h: number };
export type Size = { width: number; height: number };
export type Format = "image/png" | "image/jpeg" | "image/webp";
export type Mark = Point & {
  kind: "text" | "logo" | "mosaic" | "blur" | "block" | "arrow" | "rect" | "pen";
  color: string;
  opacity: number;
  angle: number;
  size: number;
  tile: boolean;
  text?: string;
  font?: string;
  weight?: number;
  logo?: HTMLImageElement;
  clearWhite?: boolean;
  tracking?: number;
  points?: Point[];
  hidden?: boolean;
  locked?: boolean;
};
export const full: Box = { x: 0, y: 0, w: 1, h: 1 };
export const defaults = {
  crop: full,
  ratio: 0,
  turns: 0,
  flipX: false,
  flipY: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  width: 0,
  height: 0,
  locked: true,
  quality: 85,
  format: "" as Format | "",
  background: "#ffffff",
  target: 0,
  marks: [] as Mark[],
};
export type Recipe = typeof defaults;
export const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
export const supported = (type: string | null) =>
  ["image/png", "image/jpeg", "image/webp"].includes(type || "");
export function oriented(size: Size, turns: number) {
  return turns % 2 ? { width: size.height, height: size.width } : size;
}
export function centerCrop(size: Size, ratio: number): Box {
  if (!ratio) return full;
  const w = Math.min(1, (ratio * size.height) / size.width),
    h = Math.min(1, size.width / size.height / ratio);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
export function dragCrop(start: Box, corner: string, delta: Point, size: Size, ratio: number): Box {
  if (corner === "move")
    return {
      ...start,
      x: clamp(start.x + delta.x, 0, 1 - start.w),
      y: clamp(start.y + delta.y, 0, 1 - start.h),
    };
  const left = corner.includes("w"),
    top = corner.includes("n");
  const x = start.x + (left ? start.w : 0),
    y = start.y + (top ? start.h : 0);
  const maxW = left ? x : 1 - x,
    maxH = top ? y : 1 - y;
  let w = clamp(start.w + delta.x * (left ? -1 : 1), Math.min(0.025, maxW), maxW);
  let h = clamp(start.h + delta.y * (top ? -1 : 1), Math.min(0.025, maxH), maxH);
  if (ratio) {
    const relative = (ratio * size.height) / size.width;
    w = Math.min(Math.abs(delta.x) > Math.abs(delta.y) ? w : h * relative, maxW, maxH * relative);
    h = w / relative;
  }
  return { x: left ? x - w : x, y: top ? y - h : y, w, h };
}
export function cropSize(size: Size, r: Recipe) {
  const s = oriented(size, r.turns);
  return {
    width: Math.max(1, Math.round(s.width * r.crop.w)),
    height: Math.max(1, Math.round(s.height * r.crop.h)),
  };
}
export function dimensions(size: Size, r: Recipe) {
  const natural = cropSize(size, r);
  return { width: r.width || natural.width, height: r.height || natural.height };
}
export function resize(size: Size, r: Recipe, field: "width" | "height", value: number) {
  const natural = cropSize(size, r),
    other = field === "width" ? "height" : "width";
  const n = clamp(Math.round(value), 0, 16384);
  if (!n && r.locked) return { ...r, width: 0, height: 0 };
  return {
    ...r,
    [field]: n,
    ...(r.locked ? { [other]: Math.max(1, Math.round((n * natural[other]) / natural[field])) } : {}),
  };
}
export function batchRecipe(r: Recipe, size: Size, ratio: number, maxSide: number): Recipe {
  const s = oriented(size, r.turns);
  const base = { ...r, crop: centerCrop(s, ratio), width: 0, height: 0 };
  const crop = cropSize(size, base),
    f = maxSide ? Math.min(1, maxSide / Math.max(crop.width, crop.height)) : 1;
  return {
    ...base,
    width: Math.max(1, Math.round(crop.width * f)),
    height: Math.max(1, Math.round(crop.height * f)),
  };
}
export function mark(kind: Mark["kind"], point: Point = { x: 0.5, y: 0.5 }): Mark {
  return {
    ...point,
    kind,
    color: kind === "text" ? "#ffffff" : kind === "block" ? "#111315" : "#ff681c",
    opacity: 1,
    angle: 0,
    size: kind === "logo" ? 20 : kind === "text" ? 6 : 1,
    tile: false,
  };
}
export function layerName(name: string, type: Format, tag = "edited") {
  const stem = name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name;
  return stem + "_" + tag + "." + (type === "image/jpeg" ? "jpg" : type.slice(6));
}
export function moveLayer(m: Mark, p: Point) {
  const dx = clamp(p.x) - m.x,
    dy = clamp(p.y) - m.y;
  return { ...m, x: clamp(p.x), y: clamp(p.y), points: m.points?.map((q) => ({ x: q.x + dx, y: q.y + dy })) };
}
export function limits({ width, height }: Size) {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= 8192 &&
    height <= 8192 &&
    width * height <= 16000000
  );
}
function surface(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw Error("Canvas unavailable");
  return ctx;
}
const knockout = new WeakMap<HTMLImageElement, HTMLCanvasElement>();
function whiteToAlpha(image: HTMLImageElement) {
  const cached = knockout.get(image);
  if (cached) return cached;
  const ctx = surface(image.naturalWidth, image.naturalHeight);
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.naturalWidth, image.naturalHeight);
  for (let i = 0; i < data.data.length; i += 4) {
    const low = Math.min(data.data[i], data.data[i + 1], data.data[i + 2]);
    data.data[i + 3] *= clamp((255 - low) / 36);
  }
  ctx.putImageData(data, 0, 0);
  knockout.set(image, ctx.canvas);
  return ctx.canvas;
}
function paintLayer(c: CanvasRenderingContext2D, m: Mark) {
  if (m.hidden) return;
  const { width: w, height: h } = c.canvas;
  const x = m.x * w,
    y = m.y * h,
    unit = (w * m.size) / 100;
  c.save();
  c.fillStyle = c.strokeStyle = m.color;
  c.lineWidth = Math.max(1, unit);
  c.lineJoin = c.lineCap = "round";
  if (m.kind === "text" || m.kind === "logo") {
    c.globalAlpha = m.opacity;
    c.translate(x, y);
    c.rotate((m.angle * Math.PI) / 180);
    c.font = (m.weight || 650) + " " + unit + "px " + (m.font || "system-ui");
    c.textBaseline = "middle";
    c.textAlign = "center";
    if ("letterSpacing" in c) c.letterSpacing = (unit * (m.tracking || 0)) / 100 + "px";
    const draw = (a: number, b: number) => {
      if (m.logo) {
        const height = (unit * m.logo.naturalHeight) / m.logo.naturalWidth;
        c.drawImage(m.clearWhite ? whiteToAlpha(m.logo) : m.logo, a - unit / 2, b - height / 2, unit, height);
      } else c.fillText(m.text || "", a, b);
    };
    if (m.tile) {
      const radius = Math.hypot(w, h),
        sx = Math.max(m.logo ? unit : c.measureText(m.text || "").width, w * 0.12, radius / 18) + w * 0.09;
      const sy =
        Math.max(m.logo ? (unit * m.logo.naturalHeight) / m.logo.naturalWidth : unit, h * 0.08, radius / 18) +
        w * 0.06;
      for (let i = -Math.ceil(radius / sx); i <= Math.ceil(radius / sx); i++)
        for (let j = -Math.ceil(radius / sy); j <= Math.ceil(radius / sy); j++) draw(i * sx, j * sy);
    } else draw(0, 0);
  } else {
    const end = m.points?.at(-1) || m;
    const dx = end.x * w - x,
      dy = end.y * h - y;
    const left = Math.floor(Math.min(x, x + dx)),
      top = Math.floor(Math.min(y, y + dy));
    const width = Math.ceil(Math.max(x, x + dx)) - left,
      height = Math.ceil(Math.max(y, y + dy)) - top;
    if ((m.kind === "mosaic" || m.kind === "blur") && width && height) {
      const block = Math.max(6, unit * 2);
      const mini = surface(Math.max(1, Math.ceil(width / block)), Math.max(1, Math.ceil(height / block)));
      mini.drawImage(c.canvas, left, top, width, height, 0, 0, mini.canvas.width, mini.canvas.height);
      c.imageSmoothingEnabled = m.kind === "blur";
      c.drawImage(mini.canvas, left, top, width, height);
      mini.canvas.width = 0;
    } else if (m.kind === "block") c.fillRect(left, top, width, height);
    else if (m.kind === "rect") c.strokeRect(x, y, dx, dy);
    else if (m.kind === "pen" || m.kind === "arrow") {
      c.beginPath();
      c.moveTo(x, y);
      for (const p of m.points || []) c.lineTo(p.x * w, p.y * h);
      if (m.kind === "arrow") {
        const theta = Math.atan2(dy, dx),
          len = Math.min(unit * 4, Math.hypot(dx, dy) * 0.55);
        for (const a of [-0.55, 0.55]) {
          c.moveTo(x + dx, y + dy);
          c.lineTo(x + dx - len * Math.cos(theta + a), y + dy - len * Math.sin(theta + a));
        }
      }
      c.stroke();
    }
  }
  c.restore();
}
export function paint(c: CanvasRenderingContext2D, im: HTMLImageElement, r: Recipe, format: Format) {
  const { width: w, height: h } = c.canvas;
  const s = oriented(im, r.turns);
  c.clearRect(0, 0, w, h);
  if (format === "image/jpeg") {
    c.fillStyle = r.background;
    c.fillRect(0, 0, w, h);
  }
  c.save();
  c.scale(w / r.crop.w / s.width, h / r.crop.h / s.height);
  c.translate((0.5 - r.crop.x) * s.width, (0.5 - r.crop.y) * s.height);
  c.scale(r.flipX ? -1 : 1, r.flipY ? -1 : 1);
  c.rotate((r.turns * Math.PI) / 2);
  c.imageSmoothingQuality = "high";
  c.drawImage(im, -im.width / 2, -im.height / 2);
  c.restore();
  if (r.brightness !== 100 || r.contrast !== 100 || r.saturation !== 100) {
    const data = c.getImageData(0, 0, w, h),
      p = data.data;
    for (let i = 0; i < p.length; i += 4) {
      const l = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      for (let j = i; j < i + 3; j++)
        p[j] =
          ((((l + ((p[j] - l) * r.saturation) / 100) * r.brightness) / 100 - 128) * r.contrast) / 100 + 128;
    }
    c.putImageData(data, 0, 0);
  }
  for (const layer of r.marks) paintLayer(c, layer);
}
export async function encode(im: HTMLImageElement, r: Recipe, format: Format, signal?: AbortSignal) {
  const { width, height } = dimensions(im, r);
  if (!limits({ width, height })) throw Error("8192 px / 16 MP");
  const ctx = surface(width, height);
  try {
    paint(ctx, im, r, format);
    const write = async (q: number) => {
      signal?.throwIfAborted();
      const blob = await new Promise<Blob | null>((resolve) =>
        ctx.canvas.toBlob(resolve, format, format === "image/png" ? undefined : q / 100),
      );
      if (!blob || blob.type !== format) throw Error("Unsupported encoder: " + format);
      return blob;
    };
    let quality = r.quality,
      blob = await write(quality);
    const ceiling = r.target * 1024;
    if (ceiling && blob.size > ceiling && format !== "image/png") {
      let lo = 1,
        hi = quality - 1;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2),
          test = await write(mid);
        if (test.size > ceiling) hi = mid - 1;
        else {
          blob = test;
          quality = mid;
          lo = mid + 1;
        }
      }
    }
    return { blob, quality, width, height, over: !!ceiling && blob.size > ceiling };
  } finally {
    ctx.canvas.width = 0;
  }
}
