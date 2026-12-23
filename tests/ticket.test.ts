import { cropFrame, home, transformCrop } from "../web/src/lib/ticketCrop";
import { describe, it, expect } from "vitest";
import { formatMark, ticketURL } from "../web/src/lib/ticket";
import { instanceSchema } from "../shared/src/setup";

const origin = "https://workspace.example.net";
const instance = {
  publicBaseUrl: origin,
  previewBaseUrl: "",
  filesPrefix: "files/",
  mediaPrefix: "media/",
  systemPrefix: "_system/",
};
describe("file tickets", () => {
  it("keeps the encoded public path and strips query strings and fragments", () => {
    expect(ticketURL(origin + "/s/a%20b/%23%25.html?password=never#private", origin).href).toBe(
      origin + "/s/a%20b/%23%25.html",
    );
    for (const url of [
      origin + "/files/a",
      origin + "/api/public/shares/a/content",
      "https://elsewhere.example.net/s/a",
      "https://x:y@workspace.example.net/s/a",
    ])
      expect(() => ticketURL(url, origin)).toThrow();
  });
  it("marks HTML, multi-dot filenames and media without extensions", () => {
    expect(formatMark("index.htm", "text/plain")).toBe("HTML");
    expect(formatMark("a.b.pdf", "application/pdf")).toBe("PDF");
    expect(formatMark("封面", "image/png")).toBe("IMG");
  });
  it("accepts existing config and rejects external logos, executable formats and overlong names", () => {
    expect(instanceSchema.parse(instance)).toEqual(instance);
    expect(instanceSchema.safeParse({ ...instance, siteName: "云上来信" }).success).toBe(true);
    for (const siteLogo of [
      "https://example.net/logo.jpg",
      "data:image/svg+xml;base64,YWJj",
      "data:image/png;base64," + "a".repeat(25000),
    ])
      expect(instanceSchema.safeParse({ ...instance, siteLogo }).success).toBe(false);
    expect(instanceSchema.safeParse({ ...instance, siteName: "x".repeat(41) }).success).toBe(false);
  });
});

it("clamps crop scale and translation without exposing any edge", () => {
  for (const size of [
    { width: 200, height: 1600 },
    { width: 3200, height: 200 },
    { width: 992, height: 421 },
  ]) {
    for (const zoom of [-1, 1, 1.7, 6, 10])
      for (const x of [-1e5, 0, 1e5])
        for (const y of [-1e5, 0, 1e5]) {
          const frame = cropFrame(size, { zoom, x, y });
          expect(frame.crop.zoom).toBe(Math.min(6, Math.max(1, zoom)));
          expect(frame.left).toBeLessThanOrEqual(0);
          expect(frame.top).toBeLessThanOrEqual(0);
          expect(frame.left + frame.width).toBeGreaterThanOrEqual(992 - 1e-8);
          expect(frame.top + frame.height).toBeGreaterThanOrEqual(421 - 1e-8);
        }
  }
});
it("anchors zoom at the cursor and tracks pinch centre movement", () => {
  const size = { width: 992, height: 421 };
  const point = { x: 100, y: -25 };
  expect(transformCrop(size, home, 2, point)).toEqual({ zoom: 2, x: -100, y: 25 });
  expect(transformCrop(size, home, 2, point, { x: 120, y: 0 })).toEqual({ zoom: 2, x: -80, y: 50 });
});
