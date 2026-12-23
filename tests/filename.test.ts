import { describe, it, expect } from "vitest";
import { splitName, renameTo } from "../web/src/lib/filename";

describe("extension protection", () => {
  it.each([
    ["cover.png", "cover", ".png"],
    ["report.v2.pdf", "report.v2", ".pdf"],
    ["archive.tar.gz", "archive.tar", ".gz"],
    [".env", ".env", ""],
    [".config.json", ".config", ".json"],
    ["notes.", "notes.", ""],
    ["README", "README", ""],
  ])("splits %s", (name, stem, extension) => expect(splitName(name)).toEqual({ stem, extension }));
  it("keeps dots in folder names", () => {
    expect(splitName("draft.v2", true)).toEqual({ stem: "draft.v2", extension: "" });
    expect(renameTo("draft.v2", true, "v3")).toBe("v3");
  });
  it("retains the original extension and casing without duplicating a pasted suffix", () => {
    expect(renameTo("a.PNG", false, "b")).toBe("b.PNG");
    expect(renameTo("a.PNG", false, "b.png")).toBe("b.PNG");
    expect(renameTo("a.html", false, "b.php")).toBe("b.php.html");
    expect(renameTo("report.v2.pdf", false, "report.v3")).toBe("report.v3.pdf");
    expect(renameTo("x.txt.txt", false, "x.txt")).toBe("x.txt.txt");
    expect(renameTo(".env", false, ".secrets")).toBe(".secrets");
  });
  it("only changes or removes a suffix explicitly", () => {
    expect(renameTo("a.jpg", false, "b", "png")).toBe("b.png");
    expect(renameTo("a.jpg", false, "b", "")).toBe("b");
    expect(() => renameTo("a.jpg", false, "b", "p.ng")).toThrow();
    expect(() => renameTo("a.jpg", false, "   ")).toThrow();
  });
});
