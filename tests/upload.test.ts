import { it, expect } from "vitest";
import { availableName, dropped, picked } from "../web/src/lib/upload";
import { percent } from "../web/src/components/UploadCenter";

it("reserves 100% for a confirmed upload including zero-byte files", () => {
  expect(percent({ loaded: 0, total: 0, phase: "准备中" })).toBe(0);
  expect(percent({ loaded: 0, total: 0, phase: "完成" })).toBe(100);
  expect(percent({ loaded: 35, total: 100, phase: "上传中" })).toBe(35);
  expect(percent({ loaded: 100, total: 100, phase: "合并中" })).toBe(99);
  expect(percent({ loaded: 100, total: 100, phase: "失败" })).toBeLessThan(100);
});
it("keeps relative picker paths and avoids file/folder conflicts", () => {
  const file = new File(["a"], "a.v2.pdf");
  Object.defineProperty(file, "webkitRelativePath", { value: "one/two/a.v2.pdf" });
  expect(picked(file).path).toBe("one/two/a.v2.pdf");
  const names = new Set(["files/a.v2.pdf", "files/a.v2 (2).pdf/", "files/.env"]);
  expect(availableName(file.name, "files/", names)).toBe("a.v2 (3).pdf");
  expect(availableName(".env", "files/", names)).toBe(".env (2)");
});

it("captures all drop entries before yielding, drains paged readers and preserves empty folders", async () => {
  const file = (name: string) => ({
    isFile: true,
    name,
    file: (cb: (f: File) => void) => cb(new File([], name)),
  });
  function dir(name: string, pages: unknown[][]) {
    return {
      name,
      isDirectory: true,
      createReader: () => ({ readEntries: (cb: (entries: unknown[]) => void) => cb(pages.shift() ?? []) }),
    };
  }
  let active = true;
  const roots = [dir("资料", [[file("a")], [dir("nested", [[file("b")]]), dir("empty", [])]]), file("c")];
  const items = roots.map((root) => ({
    kind: "file",
    getAsFile: () => null,
    webkitGetAsEntry: () => {
      expect(active).toBe(true);
      return root;
    },
  }));
  const result = dropped({ items } as unknown as DataTransfer);
  active = false;
  expect((await result).map((s) => s.path)).toEqual(["资料/a", "资料/nested/b", "资料/empty/", "c"]);
});

it("parses multi-line URL jobs without storing query parameters in file names", async () => {
  const { urlSources } = await import("../web/src/lib/upload");
  expect(
    urlSources("https://cdn.example.org/%E5%9B%BE.png?x=1#fragment\nhttps://cdn.example.org/b.jpg", true).map(
      (i) => i.path,
    ),
  ).toEqual(["图.png", "b.jpg"]);
  expect(() => urlSources("https://cdn.example.org/a\n".repeat(21), false)).toThrow();
  expect(() => urlSources("file:///a", false)).toThrow();
  expect(() => urlSources("http://cdn.example.org/a", true)).toThrow();
});
it("reserves remote names as files and never replaces a conflicting file", async () => {
  const { destination, urlSources } = await import("../web/src/lib/upload");
  const batch = new Map([["files/", new Set(["files/notes.html"])]]);
  const [remote] = urlSources("https://cdn.example.org/notes.html", true);
  const signal = new AbortController().signal;
  expect(await destination(remote, { prefix: "files/", category: "files" }, batch, signal)).toBe(
    "files/notes (2).html",
  );
  expect(await destination(remote, { prefix: "files/", category: "files" }, batch, signal)).toBe(
    "files/notes (3).html",
  );
});
it("bounds browser URL imports by actual bytes even without Content-Length", async () => {
  const { readSource } = await import("../web/src/lib/upload");
  const input = { path: "part.txt", url: "data:text/plain,abcdef" };
  const signal = new AbortController().signal;
  expect(await (await readSource(input, signal, 6)).text()).toBe("abcdef");
  await expect(readSource(input, signal, 5)).rejects.toThrow();
});

it("checks the entire file, including unsent bytes of a same-name, same-size replacement", async () => {
  const { fileManifest } = await import("../web/src/lib/upload");
  const { R2_PART_BYTES } = await import("../shared/src/index");
  const bytes = new Uint8Array(R2_PART_BYTES * 2 + 12);
  const file = new File([bytes], "scan.pdf", { lastModified: 1 });
  bytes[R2_PART_BYTES + 113] = 1;
  const changed = new File([bytes], "scan.pdf", { lastModified: 1 });
  const signal = new AbortController().signal;
  const a = await fileManifest(file, signal),
    b = await fileManifest(changed, signal);
  expect(a).toHaveLength(3);
  expect(a[0]).toBe(b[0]);
  expect(a[2]).toBe(b[2]);
  expect(a[1]).not.toBe(b[1]);
  await expect(fileManifest(new File([bytes], "x"), AbortSignal.abort())).rejects.toMatchObject({
    name: "AbortError",
  });
});
it("keeps API codes separate from localized feedback for retry and cancel decisions", async () => {
  const { ApiError, apiCode, errorText } = await import("../web/src/lib/storage");
  const busy = new ApiError("busy", "Retry after the current operation.");
  expect(apiCode(busy)).toBe("busy");
  expect(errorText(busy)).toContain("稍后重试");
  expect(apiCode(new Error("busy"))).toBe("");
});

it("distinguishes R2 storage allowance from file and transfer units", async () => {
  const { sizeLabel, storageLabel } = await import("../web/src/lib/storage");
  expect(storageLabel(1e10)).toBe("10 GB");
  expect(sizeLabel(220 * 1048576)).toBe("220 MiB");
  expect(storageLabel(220 * 1048576)).toBe("230.69 MB");
  expect(storageLabel(0)).toBe("0 B");
});

it("checks only candidate names in large folders, including occupied directory spellings", async () => {
  const { destination, urlSources } = await import("../web/src/lib/upload");
  const [input] = urlSources("https://cdn.example.org/sample.pdf", true);
  const cache = new Map<string, Set<string>>();
  const prior = globalThis.fetch;
  let lists = 0,
    probes = 0;
  try {
    globalThis.fetch = async (url, options) => {
      if (String(url).includes("objects?")) {
        lists++;
        return Response.json({ items: [{ key: "files/other" }], cursor: "files/other" });
      }
      expect(url).toBe("/api/objects/occupied");
      const { keys } = JSON.parse(String(options?.body));
      expect(keys.length).toBe(16);
      probes++;
      return Response.json({ occupied: probes === 1 ? keys : [keys[0] + "/"] });
    };
    const name = await destination(
      input,
      { prefix: "files/", category: "files" },
      cache,
      new AbortController().signal,
    );
    expect(name).toBe("files/sample (18).pdf");
    expect(lists).toBe(1);
    expect(probes).toBe(2);
  } finally {
    globalThis.fetch = prior;
  }
});
