import { expect, it } from "vitest";
import { extractHtml, staticView } from "../worker/src/documents";
import { outputFormat } from "../worker/src/reader";

it("keeps article structure, code and tables but excludes markup, navigation and script text", () => {
  const source =
    '<title>Test</title><nav>menu</nav><h1>One<br>Two</h1><p><a href="https://example.net/a">Read</a></p><pre><code>run a\n  run b</code></pre><table><tr><th>First</th><th>Second</th></tr><tr><td>1</td><td>2</td></tr></table><div hidden>internal</div><script>ignore()</script><img src="data:image/png;base64,AAAA" alt="Map">';
  const { markdown, text, warnings } = extractHtml(source);
  for (const part of ["# OneTwo", "[Read](https://example.net/a)", "run a\n  run b", "| --- | --- |", "Map"])
    expect(markdown).toContain(part);
  expect(text).not.toMatch(/AAAA|menu|internal|ignore/);
  expect(warnings).toEqual(["scripts"]);
});
it("strips executable markup while keeping embedded image and style for the opaque frame", () => {
  const html = staticView(
    '<style>img{width:100%}</style><img src="data:image/png;base64,AAAA" onload="bad()"><a href="javascript:bad()">Link</a><script>bad()</script><form action="/send"><input></form>',
  ).join("");
  expect(html).toContain("data:image/png;base64,AAAA");
  expect(html).toContain("img{width:100%}");
  expect(html).not.toMatch(/script|onload|bad|form|input/);
});
it("prioritizes explicit exports, then weighted Accept headers, without colliding with real filenames", () => {
  const root = "https://workspace.example.net";
  expect(outputFormat(new URL(root + "/s/draft.txt"), "*/*")).toBe("html");
  expect(outputFormat(new URL(root + "/p/draft.txt"), "text/html")).toBe("txt");
  expect(outputFormat(new URL(root + "/s/a?format=json"), "text/html")).toBe("json");
  expect(outputFormat(new URL(root + "/s/a"), "text/html;q=0.1, text/markdown;q=0.9")).toBe("md");
});
