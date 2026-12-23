import { describe, expect, it } from "vitest";
import {
  categoryFromKey,
  isPublicObjectKey,
  joinObjectKey,
  objectKeySchema,
  objectName,
  parentPrefix,
  shareIdSchema,
} from "../shared/src/index";

describe("shared key helpers", () => {
  it("classifies dual-zone prefixes", () => {
    expect(categoryFromKey("files/docs/readme.pdf")).toBe("files");
    expect(categoryFromKey("media/cover.png")).toBe("media");
    expect(categoryFromKey("_system/uploads/tmp")).toBe("system");
    expect(categoryFromKey("other/x")).toBeNull();
    expect(isPublicObjectKey("media/cover.png")).toBe(true);
    expect(isPublicObjectKey("_system/uploads/tmp")).toBe(false);
  });

  it("joins and splits object keys", () => {
    expect(joinObjectKey("media", "cover.png")).toBe("media/cover.png");
    expect(parentPrefix("files/docs/readme.pdf")).toBe("files/docs/");
    expect(objectName("files/docs/readme.pdf")).toBe("readme.pdf");
  });

  it("validates object keys and share ids", () => {
    expect(objectKeySchema.parse("files/a.txt")).toBe("files/a.txt");
    expect(() => objectKeySchema.parse("/files/a.txt")).toThrow();
    expect(shareIdSchema.parse("share_01HZX")).toBe("share_01HZX");
    expect(() => shareIdSchema.parse("bad id")).toThrow();
  });
});
it("keeps ACKS R2 SPACE identity and explicit language preferences stable", async () => {
  const { preferredLanguage, APP_DISPLAY_NAME } = await import("../shared/src/index");
  expect(APP_DISPLAY_NAME).toBe("ACKS R2 SPACE");
  expect(preferredLanguage("other=1; acks_lang=zh", "en-US")).toBe("zh");
  expect(preferredLanguage("acks_lang=en", "zh-CN")).toBe("en");
  expect(preferredLanguage("", "en-GB")).toBe("en");
  expect(preferredLanguage("acks_lang=invalid", "zh")).toBe("zh");
});

it("projects default browser and MCP uploads at direct and multipart boundaries", async () => {
  const { transferEstimate, MIB } = await import("../shared/src/index");
  const one = { calls: 1, parts: 0, classA: 1, classB: 0 };
  expect(transferEstimate(20 * MIB, "browser")).toEqual(one);
  expect(transferEstimate(MIB, "mcp")).toEqual(one);
  expect(transferEstimate(20 * MIB + 1, "browser")).toEqual({ calls: 5, parts: 3, classA: 5, classB: 0 });
  expect(transferEstimate(8 * MIB, "mcp")).toEqual({ calls: 18, parts: 1, classA: 18, classB: 15 });
  expect(transferEstimate(8 * MIB + 1, "mcp")).toEqual({ calls: 19, parts: 2, classA: 19, classB: 15 });
  expect(transferEstimate(220 * MIB, "browser")).toEqual({ calls: 30, parts: 28, classA: 30, classB: 0 });
  expect(transferEstimate(220 * MIB, "mcp")).toEqual({ calls: 442, parts: 28, classA: 442, classB: 412 });
  expect(() => transferEstimate(-1, "browser")).toThrow();
});
