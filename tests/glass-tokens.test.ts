import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Liquid Glass design tokens", () => {
  it("locks the light and dark palettes from the UI spec", () => {
    const tokens = readFileSync(new URL("../web/src/styles/tokens.css", import.meta.url), "utf8");
    expect(tokens).toContain("--bg: #f0f9ff");
    expect(tokens).toContain("--accent: #0284c7");
    expect(tokens).toContain("--bg: #0b1220");
    expect(tokens).toContain("--accent: #38bdf8");
  });

  it("includes four glass layers and reduced-transparency fallbacks", () => {
    const glass = readFileSync(new URL("../web/src/styles/glass.css", import.meta.url), "utf8");
    expect(glass).toContain(".solid-content");
    expect(glass).toContain(".glass-chrome");
    expect(glass).toContain(".glass-sheet");
    expect(glass).toContain(".glass-folder-front");
    expect(glass).toContain("prefers-reduced-transparency");
    expect(glass).toContain("@supports not");
  });
});

it("refracts inward at the rim, leaves the flat centre intact and limits map size", async () => {
  const { lensMap } = await import("../web/src/components/glass/refraction");
  const { pixels, w, h } = lensMap(160, 60, 30);
  const centre = ((h / 2) * w + w / 2) * 4;
  expect([...pixels.slice(centre, centre + 2)]).toEqual([128, 128]);
  const left = (h / 2) * w * 4;
  expect(pixels[left]).toBeGreaterThan(128);
  expect(pixels[left + 4 * (w - 1)]).toBeLessThan(128);
  expect(pixels[4 * (w / 2) + 1]).toBeGreaterThan(128);
  expect(lensMap(3000, 1000, 28).pixels.length).toBeLessThan(365000);
});
