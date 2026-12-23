// Re-render the application's own vector mark. Use the same source at all sizes.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../web/public/icons/", import.meta.url));
const source = readFileSync(dir + "icon.svg", "utf8");
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
);
try {
  for (const [name, width, opaque] of [
    ["apple-touch-icon", 180, true],
    ["icon-192", 192, false],
    ["icon-512", 512, false],
    ["icon-512-maskable", 512, true],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: width } });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(
      "<style>body{margin:0;background:" +
        (opaque ? "#111315" : "transparent") +
        "}svg{display:block;width:100%;height:100%}</style>" +
        source,
    );
    await page.screenshot({ path: dir + name + ".png", omitBackground: !opaque });
    await page.close();
  }
} finally {
  await browser.close();
}
