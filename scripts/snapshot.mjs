// Optional offline fallback for a trusted, self-contained lesson. Never open a
// profile, follow a remote URL, overwrite a file or publish the result.
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { chromium } from "playwright-core";
const [, , input, output] = process.argv;
if (!/\.html?$/i.test(input) || !/\.pdf$/i.test(output) || process.argv.length !== 4)
  throw Error("Usage: npm run snapshot -- lesson.html lesson.pdf");
if (statSync(input).size > 20 * 1024 * 1024) throw Error("Input exceeds 20 MiB");
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
);
try {
  const page = await browser.newPage({
    javaScriptEnabled: false,
    serviceWorkers: "block",
    viewport: { width: 1280, height: 900 },
  });
  await page.route("**/*", (route) => route.abort());
  await page.setContent(
    `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'">` +
      readFileSync(input, "utf8"),
  );
  await page.emulateMedia({ media: "screen" });
  const pdf = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
  writeFileSync(output, pdf, { flag: "wx", mode: 0o600 });
  console.log("Saved local PDF snapshot (%d bytes).", pdf.length);
} finally {
  await browser.close();
}
