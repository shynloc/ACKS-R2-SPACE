// A local agent can run the browser engine without any R2 credentials. No
// workspace writes or HTTP calls. Only the specified new output is created.
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
const string = { type: "string" };
const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "max-side": string,
    "target-kib": string,
    aspect: string,
    quality: string,
    rotate: string,
    text: string,
    logo: string,
    opacity: string,
    angle: string,
    tile: { type: "boolean" },
    help: { type: "boolean" },
  },
});
if (v.help || positionals.length !== 2) {
  console.log(
    "npm run image -- input.png output.webp [--aspect 3:4] [--max-side 1600] [--quality 85] [--target-kib 300] [--rotate 90] [--text label] [--logo mark.png] [--opacity 50] [--angle=-30] [--tile]",
  );
  process.exit(v.help ? 0 : 1);
}
function int(value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw Error("Option outside the permitted range");
  return n;
}
function mime(name) {
  const type = new Map([
    [".jpeg", "image/jpeg"],
    [".jpg", "image/jpeg"],
    [".png", "image/png"],
    [".webp", "image/webp"],
  ]).get(extname(name).toLowerCase());
  if (!type) throw Error("Choose a .png, .jpg, .jpeg or .webp path");
  return type;
}
function file(path) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw Error("Expected a regular image up to 32 MiB");
  return { type: mime(path), data: readFileSync(path).toString("base64") };
}
const [input, output] = positionals;
const parts = v.aspect?.split(":");
if (parts && parts.length !== 2) throw Error("Use a width:height ratio");
const task = {
  input: file(input),
  logo: v.logo ? file(v.logo) : null,
  type: mime(output),
  text: v.text?.trim(),
  ratio: parts ? int(parts[0], 1, 4096) / int(parts[1], 1, 4096) : 0,
  maxSide: int(v["max-side"] ?? 0, 0, 8192),
  quality: int(v.quality ?? 85, 1, 100),
  target: int(v["target-kib"] ?? 0, 0, 32768),
  turns: int(v.rotate ?? 0, 0, 270) / 90,
  tile: !!v.tile,
  opacity: int(v.opacity ?? 60, 1, 100) / 100,
  angle: int(v.angle ?? 0, -180, 180),
};
if (!Number.isInteger(task.turns) || task.text?.length > 180)
  throw Error("Use quarter turns and at most 180 characters");
if (task.type === "image/png" && task.target) throw Error("Choose JPEG or WebP for target compression");
const root = fileURLToPath(new URL("../", import.meta.url));
const { outputFiles } = await build({
  stdin: {
    contents: 'export * from "./web/src/studio/engine"; export {imageBlob} from "./web/src/studio/io";',
    resolveDir: root,
  },
  alias: { "@shared": resolve(root, "shared/src/index.ts") },
  bundle: true,
  write: false,
  format: "iife",
  globalName: "LocalStudio",
  platform: "browser",
});
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
);
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/*", (route) => route.abort());
  await page.route("http://localhost/engine", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><html></html>" }),
  );
  await page.goto("http://localhost/engine");
  await page.addScriptTag({ content: outputFiles[0].text });
  const { data, ...info } = await page.evaluate(async (t) => {
    const { mark, batchRecipe, encode, imageBlob, defaults } = window.LocalStudio;
    const image = (f) =>
      imageBlob(new Blob([Uint8Array.from(atob(f.data), (ch) => ch.charCodeAt(0))], { type: f.type }));
    const im = await image(t.input);
    const r = batchRecipe(
      { ...defaults, quality: t.quality, target: t.target, turns: t.turns, marks: [] },
      im,
      t.ratio,
      t.maxSide,
    );
    const options = { angle: t.angle, tile: t.tile, opacity: t.opacity };
    if (t.logo) r.marks.push({ ...mark("logo", { x: 0.8, y: 0.8 }), ...options, logo: await image(t.logo) });
    if (t.text) r.marks.push({ ...mark("text"), ...options, text: t.text });
    const { blob, width, height, quality, over } = await encode(im, r, t.type);
    if (over) throw Error("Target size not reached. Reduce --max-side.");
    const data = await new Promise((ok, no) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result.split(",")[1]);
      reader.onerror = no;
      reader.readAsDataURL(blob);
    });
    return {
      data,
      width,
      height,
      quality: t.type === "image/png" ? null : quality,
      bytes: blob.size,
      format: blob.type,
    };
  }, task);
  writeFileSync(output, Buffer.from(data, "base64"), { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify(info));
} finally {
  await browser.close();
}
