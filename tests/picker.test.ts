import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "../web/src/app/AppShell";

const view = vi.hoisted(() => ({ mobile: false }));
vi.mock("../web/src/hooks/useMediaQuery", () => ({
  useMediaQuery: (query: string) => view.mobile && query.includes("767px"),
}));
function render(path: string, mobile: boolean) {
  view.mobile = mobile;
  vi.stubGlobal("React", React);
  return renderToStaticMarkup(
    React.createElement(MemoryRouter, { initialEntries: [path] }, React.createElement(AppShell)),
  );
}
afterEach(() => vi.unstubAllGlobals());
describe("upload pickers", () => {
  it("renders a multiple image chooser without capture and a direct + button on mobile media", () => {
    const page = render("/admin/media/album/", true);
    const input = page.match(/<input[^>]+accept="image\/\*"[^>]*>/)?.[0] ?? "";
    expect(input).toContain("multiple");
    expect(input).not.toContain("capture");
    expect(page).toMatch(/<button[^>]+aria-label="上传图片"[^>]*>/);
    expect(page).not.toContain('aria-label="上传 / 新建"');
    expect(page).toContain('aria-label="更多"');
  });
  it("leaves the document picker unrestricted and preserves its upload menu", () => {
    const page = render("/admin/files", true);
    const inputs = page.match(/<input[^>]*type="file"[^>]*>/g) ?? [];
    expect(
      inputs.some(
        (tag) => tag.includes("multiple") && !tag.includes("accept") && !tag.includes("webkitdirectory"),
      ),
    ).toBe(true);
    expect(page).toContain('aria-label="上传 / 新建"');
    expect(page).toContain('aria-haspopup="menu"');
    expect(page).not.toContain('aria-label="上传图片"');
  });
  it("keeps the desktop media upload menu", () => {
    const page = render("/admin/media", false);
    expect(page).toContain('aria-label="上传 / 新建"');
    expect(page).not.toContain('aria-label="更多"');
  });
});
