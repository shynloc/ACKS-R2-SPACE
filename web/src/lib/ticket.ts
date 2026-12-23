import { currentHeader } from "./ticketCrop";
import { tr } from "../i18n";
import { encode } from "uqr";
import { APP_DISPLAY_NAME, type VisitorInfo } from "@shared";
import { sizeLabel, dateLabel } from "./storage";
import { splitName } from "./filename";

type Pen = CanvasRenderingContext2D;
const ink = "#14161c",
  warm = "#ff701a",
  slate = "#555b67";
const sans = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
const mono = 'ui-monospace, "SFMono-Regular", Menlo, monospace';

export function formatMark(name: string, mime: string) {
  const suffix = splitName(name).extension.slice(1);
  if (mime === "text/html" || /^html?$/i.test(suffix)) return "HTML";
  if (/^[a-z0-9]{1,6}$/i.test(suffix)) return suffix.toUpperCase();
  return (
    ({ image: "IMG", audio: "AUDIO", video: "VIDEO", text: "TXT" } as Record<string, string>)[
      mime.split("/")[0]
    ] || "FILE"
  );
}

function typeface(c: Pen, size: number, weight = 500, family = sans) {
  c.font = weight + " " + size + "px " + family;
}
function label(
  c: Pen,
  text: string,
  x: number,
  y: number,
  size: number,
  color = ink,
  weight = 500,
  family = sans,
) {
  typeface(c, size, weight, family);
  c.fillStyle = color;
  c.fillText(text, x, y);
}
function fit(c: Pen, text: string, width: number) {
  if (c.measureText(text).width <= width) return text;
  const points = Array.from(text);
  let result = "";
  for (const point of points) {
    if (c.measureText(result + point + "…").width > width) break;
    result += point;
  }
  return result + "…";
}
function title(c: Pen, name: string) {
  const { stem, extension } = splitName(name);
  for (const size of [62, 56, 50, 44]) {
    typeface(c, size, 700);
    if (c.measureText(name).width <= 850) {
      c.fillText(name, 110, 762);
      return;
    }
  }
  const first = fit(c, stem, 850).replace(/…$/, "");
  const suffix = fit(c, extension, 250);
  c.fillText(first, 110, 725);
  c.fillText(fit(c, stem.slice(first.length), 850 - c.measureText(suffix).width) + suffix, 110, 785);
}
function paper(c: Pen) {
  c.beginPath();
  c.moveTo(88, 40);
  c.arcTo(1036, 40, 1036, 84, 44);
  c.arc(1036, 988, 35, -Math.PI / 2, Math.PI / 2, true);
  c.arcTo(1036, 1400, 992, 1400, 44);
  c.arcTo(44, 1400, 44, 1356, 44);
  c.arc(44, 988, 35, Math.PI / 2, -Math.PI / 2, true);
  c.arcTo(44, 40, 88, 40, 44);
  c.closePath();
}
export function photoMark(c: Pen, mark: string) {
  c.save();
  const shade = c.createLinearGradient(0, 0, 992, 0);
  shade.addColorStop(0, "#070d1ec9");
  shade.addColorStop(0.55, "#070d1e9e");
  shade.addColorStop(1, "#070d1e00");
  c.fillStyle = shade;
  c.fillRect(0, 0, 992, 421);
  typeface(c, mark.length > 4 ? 103 : 132, 850);
  c.fillStyle = "#fff";
  c.shadowColor = "#0009";
  c.shadowBlur = 7;
  c.fillText(mark, 55, 192, 520);
  c.restore();
}

export function scene(c: Pen, mark: string, image?: HTMLImageElement) {
  if (image) {
    c.save();
    c.translate(44, 184);
    c.drawImage(image, 0, 0, 992, 421);
    photoMark(c, mark);
    c.restore();
    return;
  }
  c.save();
  c.beginPath();
  c.rect(44, 184, 992, 421);
  c.clip();
  const sky = c.createLinearGradient(0, 184, 0, 585);
  sky.addColorStop(0, "#ff6820");
  sky.addColorStop(0.67, "#ffb967");
  sky.addColorStop(1, "#ffefd0");
  c.fillStyle = sky;
  c.fillRect(44, 184, 992, 421);
  c.fillStyle = "#fff2cb";
  c.beginPath();
  c.arc(797, 406, 144, 0, Math.PI * 2);
  c.fill();
  // A small landscape printed across the ticket, independent of file contents.
  for (const [i, color] of ["#f7944a", "#f26529", "#d74720", "#99311f", "#49222a", "#191a22"].entries()) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(44, 620);
    const seed = i * 11;
    for (let x = 44; x <= 1038; x += 2) {
      const ridge =
        Math.sin(x * 0.012 + seed) * 25 +
        Math.sin(x * 0.031 + i) * 9 +
        Math.cos(x * 0.082 - seed) * 4 +
        Math.sin(x * 0.391 + i) * 2;
      c.lineTo(x, 496 + i * 24 + ridge - (x > 620 ? (x - 620) * 0.18 : 0));
    }
    c.lineTo(1038, 620);
    c.fill();
  }
  c.fillStyle = ink;
  typeface(c, mark.length > 4 ? 103 : 132, 850);
  c.fillText(mark, 99, 376, 520);
  c.lineWidth = 3;
  c.setLineDash([9, 12]);
  c.strokeStyle = "#ffffffde";
  c.beginPath();
  c.moveTo(103, 475);
  c.bezierCurveTo(328, 372, 457, 556, 654, 402);
  c.stroke();
  c.setLineDash([]);
  c.fillStyle = "white";
  c.beginPath();
  c.arc(103, 475, 8, 0, Math.PI * 2);
  c.fill();
  // Folded paper plane, lit from the top.
  c.translate(652, 389);
  c.rotate(-0.17);
  const face = (color: string, pts: number[][]) => {
    c.fillStyle = color;
    c.beginPath();
    for (const [x, y] of pts) c.lineTo(x, y);
    c.closePath();
    c.fill();
  };
  c.shadowColor = "#8e341837";
  c.shadowBlur = 14;
  c.shadowOffsetY = 12;
  face("#fffcf4", [
    [-89, -49],
    [242, -113],
    [-2, 0],
  ]);
  c.shadowColor = "transparent";
  face("#afb5c7", [
    [-2, 0],
    [242, -113],
    [14, 98],
  ]);
  face("#4b5270", [
    [41, 21],
    [242, -113],
    [14, 98],
  ]);
  face("white", [
    [41, 21],
    [242, -113],
    [111, 102],
  ]);
  c.restore();
}
async function header(c: Pen, url: URL, brand: VisitorInfo["brand"]) {
  c.fillStyle = ink;
  c.fillRect(44, 40, 992, 144);
  const image = new Image();
  if (brand.siteLogo) {
    image.src = brand.siteLogo;
    await image.decode().catch(() => {});
  }
  c.fillStyle = "#fff";
  c.beginPath();
  c.roundRect(101, 72, 80, 80, 18);
  c.fill();
  if (image.naturalWidth) {
    const scale = 68 / Math.max(image.naturalWidth, image.naturalHeight);
    const w = image.naturalWidth * scale,
      h = image.naturalHeight * scale;
    c.drawImage(image, 141 - w / 2, 112 - h / 2, w, h);
  } else {
    c.strokeStyle = ink;
    c.lineWidth = 4;
    c.lineJoin = "round";
    c.lineCap = "round";
    for (const y of [102, 113, 124]) {
      c.beginPath();
      c.moveTo(119, y);
      c.lineTo(141, y + 10);
      c.lineTo(163, y);
      if (y === 102) {
        c.lineTo(141, y - 10);
        c.closePath();
      }
      c.stroke();
    }
  }
  typeface(c, 36, 700);
  c.fillStyle = "#fff";
  c.fillText(fit(c, brand.siteName || APP_DISPLAY_NAME, 558), 204, 108);
  typeface(c, 24, 500, mono);
  c.fillStyle = "#d3d4da";
  c.fillText(fit(c, url.host, 550), 204, 144);
  c.textAlign = "right";
  label(c, "FILE PASS", 976, 121, 30, "#fff", 650, mono);
  c.textAlign = "left";
}

export function ticketURL(href: string, origin: string) {
  const url = new URL(href);
  if (
    !(/^\/s\//.test(url.pathname) || /^\/p\/[a-z0-9_-]{3,60}$/.test(url.pathname)) ||
    url.origin !== origin ||
    url.username ||
    url.password
  )
    throw new Error(tr("分享地址无效。", "Invalid share URL."));
  url.hash = "";
  url.search = "";
  return url;
}
export async function renderTicket(info: VisitorInfo, href: string): Promise<File> {
  const url = ticketURL(href, location.origin);
  // Never send the link, access code or branding to a QR service.
  let qr;
  try {
    qr = encode(url.href, { ecc: "M", border: 4 });
  } catch {
    throw new Error(
      tr("链接过长，无法生成二维码，请缩短文件名或目录。", "Link too long. Shorten the file or folder name."),
    );
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1440;
  const c = canvas.getContext("2d");
  if (!c) throw new Error(tr("浏览器不支持图片导出。", "Image export is unavailable in this browser."));
  c.fillStyle = "#e7e9ee";
  c.fillRect(0, 0, 1080, 1440);
  c.shadowColor = "#23253729";
  c.shadowBlur = 29;
  c.shadowOffsetY = 9;
  paper(c);
  c.fillStyle = "white";
  c.fill("evenodd");
  c.shadowColor = "transparent";
  paper(c);
  c.clip("evenodd");
  await header(c, url, info.brand);
  const mark = info.kind === "folder" ? "DIR" : formatMark(info.name, info.contentType);
  scene(c, mark, await currentHeader().catch(() => undefined));
  label(
    c,
    info.kind === "folder" ? tr("文件夹名称", "Folder name") : tr("文件名称", "File name"),
    110,
    675,
    28,
    slate,
    600,
  );
  c.fillStyle = ink;
  title(c, info.name);
  c.fillStyle = "#e1e3e8";
  c.fillRect(110, 821, 860, 2);
  const offset = info.expiresAt ? -new Date(info.expiresAt * 1000).getTimezoneOffset() : 0;
  const zone =
    "UTC" +
    (offset < 0 ? "-" : "+") +
    Math.floor(Math.abs(offset) / 60) +
    (offset % 60 ? ":" + String(Math.abs(offset) % 60).padStart(2, "0") : "");
  const end = info.expiresAt ? dateLabel(info.expiresAt) + " " + zone : tr("永久有效", "No expiry");
  for (const [x, caption, value] of [
    [
      110,
      info.kind === "folder" ? tr("合计大小", "Total size") : tr("文件大小", "File size"),
      sizeLabel(info.size),
    ],
    [394, tr("有效期", "Expires"), end],
  ] as const) {
    label(c, caption, x, 879, 27, slate);
    // Localized expiry strings and half-hour offsets can overflow a fixed column.
    const available = x === 110 ? 266 : 582;
    typeface(c, 35, 650, mono);
    const measured = c.measureText(value).width;
    const size = Math.min(35, Math.floor((35 * available) / Math.max(1, measured)));
    label(c, value, x, 934, size, ink, 650, mono);
  }
  c.strokeStyle = "#abb1bc";
  c.lineWidth = 3;
  c.setLineDash([14, 14]);
  c.beginPath();
  c.moveTo(97, 988);
  c.lineTo(983, 988);
  c.stroke();
  c.setLineDash([]);
  c.fillStyle = warm;
  c.fillRect(110, 1086, 70, 10);
  label(c, tr("扫码打开分享", "Scan to open"), 106, 1180, 49, ink, 750);
  label(
    c,
    info.requiresPassword ? tr("需要提取码", "Passcode required") : tr("无需提取码", "No passcode"),
    110,
    1243,
    32,
    slate,
  );
  const access = info.allowDownload
    ? tr("允许下载", "Downloads allowed")
    : info.canPreview || info.htmlPreview
      ? tr("仅供预览", "Preview only")
      : tr("未开放下载", "Download disabled");
  label(c, access, 110, 1294, 32, slate);
  const pitch = Math.floor(374 / qr.size);
  const left = Math.round(810 - (qr.size * pitch) / 2),
    top = Math.round(1197 - (qr.size * pitch) / 2);
  c.fillStyle = "#08090b";
  qr.data.forEach((row, y) =>
    row.forEach((bit, x) => {
      if (bit) c.fillRect(left + x * pitch, top + y * pitch, pitch, pitch);
    }),
  );
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (result) =>
        result
          ? resolve(result)
          : reject(new Error(tr("图片导出失败，请重试。", "Image export failed. Try again."))),
      "image/png",
    ),
  );
  return new File([blob], Array.from(info.name).slice(0, 64).join("") + tr("-分享卡.png", "-share.png"), {
    type: "image/png",
  });
}
