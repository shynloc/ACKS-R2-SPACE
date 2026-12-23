/** A rounded rectangular lens. Red and green encode where to sample the
 * backdrop. Only the bevel bends light; the flat centre stays undistorted. */
export function lensMap(width: number, height: number, corner: number, zoom = false) {
  const radius = Math.min(corner, width / 2, height / 2);
  const depth = Math.min(radius, zoom ? 12 : 14);
  const scale = zoom ? 11 : 32;
  // Bound the cost of very tall menus and wide desktop headers.
  const resolution = Math.min(1, Math.sqrt(90000 / (width * height)));
  const w = Math.max(1, Math.round(width * resolution)),
    h = Math.max(1, Math.round(height * resolution));
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const dy = ((y + 0.5) * height) / h - height / 2;
    const ny = Math.sign(dy) * Math.max(0, Math.abs(dy) - height / 2 + radius);
    for (let x = 0; x < w; x++) {
      const dx = ((x + 0.5) * width) / w - width / 2;
      const nx = Math.sign(dx) * Math.max(0, Math.abs(dx) - width / 2 + radius);
      const distance = Math.sqrt(nx * nx + ny * ny);
      const t = Math.min(1, Math.max(0, (radius - distance) / depth));
      const bend = ((1 - t) * (1 - t)) / (distance || 1);
      const i = (y * w + x) * 4;
      // The inner part of the travelling lens also magnifies the label beneath it.
      pixels[i] = 128 - 121 * bend * nx - (zoom ? dx * 1.7 : 0);
      pixels[i + 1] = 128 - 121 * bend * ny - (zoom ? dy * 1.7 : 0);
      pixels[i + 3] = 255;
    }
  }
  return { pixels, w, h, scale };
}
