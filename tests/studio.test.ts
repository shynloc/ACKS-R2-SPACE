import { it, expect } from "vitest";
import {
  batchRecipe,
  centerCrop,
  cropSize,
  defaults,
  dragCrop,
  layerName,
  limits,
  resize,
  oriented,
} from "../web/src/studio/engine";
const size = { width: 1600, height: 900 };
it("uses the selected crop rather than the source ratio when resizing", () => {
  const r = { ...defaults, crop: centerCrop(size, 1) };
  expect(cropSize(size, r)).toEqual({ width: 900, height: 900 });
  expect(resize(size, r, "width", 800)).toMatchObject({ width: 800, height: 800 });
  expect(resize(size, { ...r, locked: false }, "width", 800)).toMatchObject({ width: 800, height: 0 });
  expect(oriented(size, 1)).toEqual({ width: 900, height: 1600 });
});
it("keeps every crop corner in the picture including extremes and drags", () => {
  for (const ratio of [0, 1, 4 / 3, 9 / 16, 992 / 421])
    for (const k of ["nw", "se", "ne", "sw", "move"])
      for (const x of [-5, 0.3, 8]) {
        const box = dragCrop(centerCrop(size, ratio), k, { x, y: -x }, size, ratio);
        expect(box.x).toBeGreaterThanOrEqual(-1e-10);
        expect(box.y).toBeGreaterThanOrEqual(-1e-10);
        expect(box.w + box.x).toBeLessThanOrEqual(1.00001);
        expect(box.h + box.y).toBeLessThanOrEqual(1.00001);
        if (ratio) expect((box.w * size.width) / (box.h * size.height)).toBeCloseTo(ratio);
      }
});
it("scales each batch source independently and does not upscale small pictures", () => {
  expect(batchRecipe(defaults, size, 1, 600)).toMatchObject({ width: 600, height: 600 });
  expect(batchRecipe(defaults, { width: 300, height: 100 }, 0, 600)).toMatchObject({
    width: 300,
    height: 100,
  });
  expect(layerName("01 春天.v2.png", "image/webp")).toBe("01 春天.v2_edited.webp");
  expect(limits({ width: 9000, height: 20 })).toBe(false);
  expect(limits({ width: 5000, height: 5000 })).toBe(false);
});
