import { tr } from "../i18n";
export async function prepareLogo(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error(
      tr("请选择 5 MB 以内的 PNG、JPEG 或 WebP 标识。", "Choose a PNG, JPEG or WebP logo up to 5 MB."),
    );
  const image = new Image();
  const source = URL.createObjectURL(file);
  try {
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(tr("此浏览器无法处理图片。", "This browser cannot process the image."));
    // Preserve proportions and strip metadata before saving to instance_settings.
    for (const size of [192, 144, 96, 64]) {
      const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const uri = canvas.toDataURL("image/webp", 0.88);
      if (uri.length <= 24000) return uri;
    }
    throw new Error(tr("请换一张更小的标识图片。", "Try a smaller logo."));
  } finally {
    URL.revokeObjectURL(source);
  }
}
