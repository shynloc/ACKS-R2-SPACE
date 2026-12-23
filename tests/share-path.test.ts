import { expect, it } from "vitest";
import { decodeSharePath, displayShareUrl, encodeSharePath, readableShareUrl } from "../shared/src/sharePath";
it("round trips filenames through the clipboard without changing URL structure", () => {
  const name = "手册 目录/中文 #? 100% %20.pdf";
  const url = "https://space.example.net/s/" + encodeSharePath(name);
  const display = readableShareUrl(url);
  expect(display).toContain("/s/手册 目录/中文 ");
  expect(display).toContain("%23%3F");
  expect(decodeSharePath(new URL(display).pathname.slice(3))).toBe(name);
});
it.each(["", "/doc", "folder//doc", "a/%2E%2E/b", "a/%2f/b", "a/%5C", "%00", "a/%zz"])(
  "rejects ambiguous path %s",
  (value) => {
    expect(decodeSharePath(value)).toBeNull();
  },
);

it.each([
  "Field Notes on Light, Shadow, and Colour (Studio Edition) (part 1, part 2).epub",
  "个人书架, 2026/夏日 + 秋日, Vol. 1 (修订版).pdf",
  "文档, 资料/合订本：A&B;C+D=E @ $5: 初稿/",
])("displays and copies punctuation in %s without URI escape sequences", (name) => {
  const base = "https://space.example.net/s/";
  const url = base + encodeSharePath(name);
  expect(url).toContain("%2C");
  expect(displayShareUrl(url)).toBe(base + name);
  expect(readableShareUrl(url)).toBe(base + name);
  expect(decodeSharePath(new URL(readableShareUrl(url)).pathname.slice(3))).toBe(name.replace(/\/$/, ""));
});

it.each(["原稿 #1? 100%.pdf", "notes%2C, draft%20.txt", "a%2Fb/说明, %23.md", "report, final "])(
  "shows the original characters and preserves the copy target for %s",
  (name) => {
    const base = "https://space.example.net/s/";
    const url = base + encodeSharePath(name);
    expect(displayShareUrl(url)).toBe(base + name);
    const copy = new URL(readableShareUrl(url));
    expect(copy.search + copy.hash).toBe("");
    expect(decodeSharePath(copy.pathname.slice(3))).toBe(name);
  },
);
it("leaves non-path values and malformed escapes alone", () => {
  expect(displayShareUrl("/s/a%2cb?key=%2C#%2C")).toBe("/s/a,b?key=%2C#%2C");
  expect(displayShareUrl("/s/bad%zz")).toBe("/s/bad%zz");
});
