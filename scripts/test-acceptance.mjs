// Run against disposable local Wrangler instances only. No configurable remote
// URL, user profile, Cloudflare login, saved credentials or production bindings.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import {
  mkdirSync,
  realpathSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createServer } from "node:net";
import { createServer as httpServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "playwright-core";
import { makeUploader } from "./agent-image.mjs";
import { doctor } from "./doctor.mjs";

if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== "--report"))
  throw Error("Only --report is supported. This test runs locally.");
const name = "示例 Notes, " + "Long file name and URL ".repeat(6) + "Volume 2.txt",
  file = encodeURIComponent(name);
const bytes = Buffer.from("ACKS local acceptance\n");
const user = randomUUID(),
  password = randomUUID();
const root = realpathSync(mkdtempSync(join(tmpdir(), "acks-accept-")));
const config = join(root, "wrangler.jsonc");
const cli = resolve("node_modules/wrangler/bin/wrangler.js");
const env = {
  HOME: root,
  PATH: process.env.PATH,
  TMPDIR: root,
  WRANGLER_SEND_METRICS: "false",
  WRANGLER_HIDE_BANNER: "true",
};
const opts = { cwd: root, env };
const stages = [];
let stage = "first-run",
  browser,
  step = "";
const begin = (label) => {
  stage = label;
  step = "";
  console.log("Checking", stage);
};
const pass = () => stages.push(stage);
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function address() {
  const socket = createServer();
  const port = await new Promise((ok, fail) => {
    socket.once("error", fail);
    socket.listen(0, "127.0.0.1", () => ok(socket.address().port));
  });
  await new Promise((ok) => socket.close(ok));
  return "http://127.0.0.1:" + port;
}

function prepare() {
  assert(existsSync("web/dist/index.html"), "Build the web client first");
  const template = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  writeFileSync(
    config,
    JSON.stringify({
      name: "acks-local-acceptance",
      main: resolve("worker/src/index.ts"),
      compatibility_date: template.compatibility_date,
      compatibility_flags: ["nodejs_compat"],
      assets: {
        directory: resolve("web/dist"),
        binding: "ASSETS",
        not_found_handling: "single-page-application",
        run_worker_first: true,
      },
      d1_databases: [
        {
          binding: "DB",
          database_name: "local-check",
          database_id: "00000000-0000-4000-8000-000000000000",
          migrations_dir: resolve("migrations"),
        },
      ],
      r2_buckets: [{ binding: "BUCKET", bucket_name: "local-check" }],
      vars: {
        APP_VERSION: template.vars.APP_VERSION,
        PUBLIC_BASE_URL: "https://workspace.example.com",
        PREVIEW_BASE_URL: "https://preview.example.com",
        PUBLISH_ORIGIN: "https://pages.example.org",
        FILES_PREFIX: "files/",
        MEDIA_PREFIX: "media/",
        SYSTEM_PREFIX: "_system/",
      },
    }),
  );
  writeFileSync(
    join(root, ".dev.vars"),
    "ADMIN_USERNAME=" + user + "\nADMIN_PASSWORD=" + password + "\nSESSION_SECRET=" + randomUUID() + "\n",
    { mode: 0o600, flag: "wx" },
  );
}
function migrate(state) {
  execFileSync(process.execPath, [cli, "d1", "migrations", "apply", "DB", "--local", "--persist-to", state], {
    ...opts,
    timeout: 180000,
    stdio: "ignore",
  });
}
async function serve(origin, state, run) {
  const worker = spawn(
    process.execPath,
    [cli, "dev", "--local", "--persist-to", state, "--ip", "127.0.0.1", "--port", new URL(origin).port],
    { ...opts, stdio: "ignore" },
  );
  const exited = new Promise((ok, fail) => {
    worker.once("exit", ok);
    worker.once("error", fail);
  });
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) {
      assert.equal(worker.exitCode, null, "Local Worker exited");
      const r = await fetch(origin + "/admin/login", {
        redirect: "manual",
        signal: AbortSignal.timeout(2000),
      }).catch(() => null);
      if (r?.body) await r.body.cancel();
      if (r?.ok) {
        ready = true;
        break;
      }
      await sleep(250);
    }
    assert(ready, "Local Worker failed to start");
    assert.equal((await fetch(origin + "/api/objects", { redirect: "manual" })).status, 401);
    await run();
  } finally {
    worker.kill("SIGTERM");
    await Promise.race([exited, sleep(5000, null, { ref: false })]);
    if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
    await exited;
  }
}
async function credentials(page) {
  await page.locator("input[name=username]").fill(user);
  await page.locator("input[name=password]").fill(password);
}
async function login(page, origin) {
  await page.goto(origin + "/admin/login?lang=en", { waitUntil: "networkidle" });
  await credentials(page);
  await page.locator("form button").click();
  await page.waitForURL("**/admin");
}

// Capture only a real, same-state callback on an ephemeral loopback listener.
// Never log URLs, codes, cookies or tokens, including on test failure.
async function authorize(origin, clientName, resource) {
  step = "register";
  const state = randomUUID(),
    verifier = randomBytes(32).toString("base64url");
  const listener = httpServer((req, res) => {
    let callback;
    try {
      callback = new URL(req.url, "http://127.0.0.1");
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const ok =
      callback.pathname === "/callback" &&
      callback.searchParams.get("state") === state &&
      callback.searchParams.get("iss") === origin;
    res.writeHead(ok ? 200 : 400, {
      "content-type": "text/plain",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    });
    res.end(ok ? "OK" : "Invalid callback");
  });
  await new Promise((ok, fail) => {
    listener.once("error", fail);
    listener.listen(0, "127.0.0.1", ok);
  });
  const redirect_uri = "http://127.0.0.1:" + listener.address().port + "/callback";
  try {
    const register = await fetch(origin + "/register", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: clientName, redirect_uris: [redirect_uri] }),
    });
    assert.equal(register.status, 201);
    const { client_id } = await register.json();
    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      state,
      response_type: "code",
      scope: "mcp",
      resource,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    const consent = await browser.newPage({ locale: "en-US" });
    step = "consent";
    await consent.goto(origin + "/authorize?" + params);
    await credentials(consent);
    await consent.locator('button[value="allow"]').click();
    step = "callback";
    await consent.waitForURL((url) => url.origin + url.pathname === redirect_uri);
    const callback = new URL(consent.url()).searchParams;
    assert(callback.get("state") === state && callback.get("iss") === origin && callback.get("code"));
    await consent.close();
    step = "exchange";
    const exchange = (data) =>
      fetch(origin + "/token", {
        method: "POST",
        redirect: "error",
        body: new URLSearchParams({ resource, client_id, ...data }),
      });
    const tokens = await exchange({
      grant_type: "authorization_code",
      code: callback.get("code"),
      code_verifier: verifier,
      redirect_uri,
    });
    assert.equal(tokens.status, 200);
    const { access_token, refresh_token } = await tokens.json();
    assert(access_token && refresh_token);
    return { access_token, refresh_token, client_id, exchange };
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
}
async function oauth(origin, page) {
  const clientName = "Local acceptance",
    resource = origin + "/mcp";
  const { access_token, refresh_token, client_id, exchange } = await authorize(origin, clientName, resource);
  step = "sdk-connect";
  const headers = { authorization: "Bearer " + access_token };
  const client = new Client({ name: clientName, version: "1.0.0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers, redirect: "error" } }),
    );
    const { tools } = await client.listTools();
    assert.equal(new Set(tools.map((t) => t.name)).size, 30);
    const stats = await client.callTool({ name: "get_storage_stats", arguments: {} });
    assert(!stats.isError);
    const totals = JSON.parse(stats.content[0].text).total;
    assert.deepEqual(totals, { count: 1, bytes: bytes.length });
    // A real SDK client reads the same content as an unauthenticated browser.
    // Inputs stay in the disposable loopback instance. Do not log titles or URLs.
    step = "reader-upload";
    const key = "files/reader-sample.html";
    const fixture = process.env.ACKS_READER_FIXTURE;
    const content = fixture
      ? readFileSync(fixture)
      : Buffer.from("<h1>Workshop</h1><p>Reader check</p><script>throw new Error()</script>");
    const uploaded = await page.request.put(origin + "/api/objects?key=" + encodeURIComponent(key), {
      headers: { origin, "content-type": "text/html" },
      data: content,
    });
    assert.equal(uploaded.status(), 200);
    const call = async (name, args) => {
      const reply = await client.callTool({ name, arguments: args });
      assert(!reply.isError, name);
      return JSON.parse(reply.content[0].text);
    };
    step = "agent-image";
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    writeFileSync(join(root, "example.png"), pixel);
    const upload = makeUploader({ client, origin, root });
    const photo = await upload({ path: "example.png" });
    assert(photo.verified && photo.public && photo.direct_url === origin + "/media/example.png");
    assert(!JSON.stringify(photo).includes("Bearer"));
    mkdirSync(join(root, "approved"));
    await assert.rejects(
      makeUploader({ client, origin, root: join(root, "approved") })({ path: "../example.png" }),
    );
    await call("delete_objects", { keys: [photo.key], confirm: true });
    step = "reader-preflight";
    const draft = await call("publish_page", { key });
    assert(!draft.published && draft.preflight.characters > 0);
    step = "reader-publish";
    const published = await call("publish_page", { key, slug: "reader-sample", confirm: true });
    assert.equal(published.url, origin + "/p/reader-sample");
    assert.equal(published.checks.markdown, 200);
    step = "reader-mcp";
    const outline = await call("get_document_outline", { key });
    const doc = await call("get_markdown", { key, limit: 24000 });
    assert(doc.content.length > 0 && !doc.content.includes("data:image/"));
    const shared = await call("read_share", { url: published.url, limit: 24000 });
    assert.equal(shared.content, doc.content);
    step = "reader-anonymous";
    const md = await fetch(published.markdown, { redirect: "error" });
    assert.equal(md.status, 200);
    const fullText = await md.text();
    assert(fullText.startsWith(doc.content));
    if (!fixture) assert(fullText.includes("Reader check"));
    const publicPage = await fetch(published.url, { redirect: "error" });
    assert.equal(publicPage.status, 200);
    assert((await publicPage.text()).includes("<article>"));
    console.log(
      "Local reader verified",
      JSON.stringify({
        sourceBytes: content.length,
        markdownBytes: Buffer.byteLength(fullText),
        headings: outline.sections.length,
        complete: doc.next_offset === null && doc.content === fullText,
      }),
    );
    step = "workspace-navigation";
    await page.goto(origin + "/admin");
    await page.locator(".shelf .pub").first().waitFor();
    await page.goto(origin + "/admin/pages");
    const publication = page.locator(".page-grid .pub").first();
    await publication.locator(".pub-url").waitFor();
    await publication.locator(".star-action").click();
    await page.locator(".star-action[aria-pressed=true]").first().waitFor();
    await page.goto(origin + "/admin/favorites");
    await page.locator(".asset").filter({ hasText: "reader-sample.html" }).waitFor();
    await page.locator(".select-page").click();
    await page.locator(".batch-actions").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".batch-bar").waitFor({ state: "detached" });
    await page.goto(origin + "/admin/analytics");
    await page.locator(".daily").waitFor();
    assert.equal(await page.locator(".daily > div").count(), 7);
    step = "reader-cleanup";
    await call("revoke_share", { id: published.share_id });
    assert.equal((await fetch(published.markdown)).status, 410);
    assert.equal(
      (
        await page.request.post(origin + "/api/objects/delete", {
          headers: { origin },
          data: { keys: [key], confirm: true },
        })
      ).status(),
      200,
    );
  } finally {
    await client.close();
  }
  step = "revoke-dialog";
  await page.goto(origin + "/admin/connect");
  await button(page, "Revoke " + clientName).click();
  step = "confirm-revocation";
  const revoked = page.waitForResponse(
    (r) => r.request().method() === "DELETE" && r.url().endsWith("/api/access/clients/" + client_id),
  );
  await page.locator("dialog[open] input[type=range]").press("End");
  assert.equal((await revoked).status(), 200);
  const again = await fetch(resource, {
    method: "POST",
    redirect: "error",
    headers: {
      ...headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 2 }),
  });
  assert.equal(again.status, 401);
  const refresh = await exchange({ grant_type: "refresh_token", refresh_token });
  assert.equal(refresh.status, 400);
  assert.equal((await refresh.json()).error, "invalid_grant");
}

// The long, protected share must never expand the title column or obscure
// controls. Check the actual layout, including the compact sidebar.
async function checkShareRow(page, row, origin) {
  for (const [width, height] of [
    [1295, 845],
    [1024, 640],
    [768, 520],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(
      (w) => (w < 768 ? !!document.querySelector(".mobile-head") : !!document.querySelector(".sidebar")),
      width,
    );
    const fits = await row.evaluate(async (article) => {
      await document.fonts.ready;
      await Promise.all(article.getAnimations().map((a) => a.finished.catch(() => {})));
      const box = (e) => e.getBoundingClientRect();
      const inside = (child, parent) => {
        const c = box(child),
          p = box(parent);
        return (
          c.left >= p.left - 1 && c.right <= p.right + 1 && c.top >= p.top - 1 && c.bottom <= p.bottom + 1
        );
      };
      const rail = document.querySelector(".sidebar");
      const main = article.querySelector(".share-main");
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        article.scrollWidth <= article.clientWidth + 1 &&
        main.scrollWidth <= main.clientWidth + 1 &&
        ["strong", "a", "small"].every((s) => inside(main.querySelector(s), main)) &&
        [...article.querySelectorAll(".share-actions button")].every((el) => inside(el, article)) &&
        (!rail || inside(rail.querySelector(".tabs"), rail))
      );
    });
    assert(fits, "Share layout overflow at " + width);
  }
  await page.setViewportSize({ width: 1295, height: 845 });
  await page.locator(".sidebar").waitFor();
  const full = origin + "/s/" + name;
  assert.equal(await row.locator(".share-main strong").getAttribute("title"), name);
  assert.equal(await row.locator(".share-main a").getAttribute("title"), full);
  // Do not overwrite the computer's clipboard from a test.
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copiedShare = text;
        },
      },
    }),
  );
  await button(row, "Copy").click();
  await page.waitForFunction(() => !!window.copiedShare);
  assert.equal(await page.evaluate(() => window.copiedShare), full);
  await button(row, "Create share card").click();
  await page.locator(".ticket-dialog img").waitFor();
  await button(page, "Close card").click();
  await page.locator(".ticket-dialog").waitFor({ state: "detached" });
}

async function exercise(origin, page, guest) {
  begin("first-run");
  await login(page, origin);
  assert.equal(await page.locator("[name=publicBaseUrl]").inputValue(), origin);
  await page.locator("[name=previewBaseUrl]").fill("");
  const save = page.waitForResponse(
    (r) => r.url() === origin + "/api/settings" && r.request().method() === "POST",
  );
  await button(page, "Verify & save").click();
  assert.equal((await save).status(), 200);
  assert((await doctor(origin)).every((r) => r.ok));
  pass();

  begin("upload");
  await page.goto(origin + "/admin/files", { waitUntil: "networkidle" });
  const picker = page.waitForEvent("filechooser");
  await page.locator(".empty.pick-files").click();
  await (await picker).setFiles({ name, mimeType: "text/plain", buffer: bytes });
  const item = page.locator(".asset").filter({ hasText: name });
  await item.waitFor();
  const privateFile = origin + "/files/" + file;
  const content = origin + "/api/public/shares/" + file + "/content";
  assert((await (await page.request.get(privateFile)).body()).equals(bytes));
  assert.equal((await guest.request.get(privateFile)).status(), 401);
  pass();

  begin("passcode");
  const code = randomUUID();
  await item.locator(".share-status").click();
  await page.getByRole("switch", { name: "Require passcode" }).check();
  await page.getByLabel("Passcode", { exact: true }).fill(code);
  await button(page, "Create share link").click();
  await page.getByText("Share created", { exact: true }).waitFor();
  await guest.goto(origin + "/s/" + file);
  assert.equal((await guest.request.get(content)).status(), 403);
  for (const [input, status] of [
    [randomUUID(), 403],
    [code, 200],
  ]) {
    await guest.locator("#pass").fill(input);
    const verify = guest.waitForResponse((r) => r.url().endsWith("/verify"));
    await button(guest, "Unlock").click();
    assert.equal((await verify).status(), status);
  }
  await guest.getByText("ACKS local acceptance", { exact: true }).waitFor();
  assert((await (await guest.request.get(content + "?download=1")).body()).equals(bytes));
  assert.equal((await fetch(content)).status, 403);
  pass();

  begin("share-revocation");
  await page.goto(origin + "/admin/shares");
  const row = page.locator("article").filter({ hasText: name });
  step = "share-layout";
  await row.waitFor();
  await checkShareRow(page, row, origin);
  step = "share-menu";
  const more = button(row, "More actions · " + name);
  const action = (label) => page.getByRole("menuitem", { name: label, exact: true });
  await more.click();
  await action("Delete").waitFor();
  await action("Edit").click();
  await button(page, "Close sharing").click();
  await page.locator(".share-dialog").waitFor({ state: "detached" });
  await more.click();
  await action("Revoke").click();
  await row.getByText("Revoked", { exact: true }).waitFor();
  await more.click();
  await action("Restore").waitFor();
  await page.keyboard.press("Escape");
  assert.equal((await guest.request.get(content)).status(), 410);
  pass();

  begin("trash-restore");
  await page.goto(origin + "/admin/files");
  await button(page, name + " More actions").click();
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await page.locator("dialog[open] input[type=range]").press("End");
  await item.waitFor({ state: "detached" });
  assert.equal((await page.request.get(privateFile)).status(), 404);
  await page.goto(origin + "/admin/trash");
  page.once("dialog", (d) => d.accept());
  await button(row, "Restore").click();
  await row.waitFor({ state: "detached" });
  assert((await (await page.request.get(privateFile)).body()).equals(bytes));
  assert.equal((await guest.request.get(content)).status(), 404);
  pass();

  // Cover the regression where Save copy on one photo could export the entire lightbox.
  step = "image-studio";
  const media = ["studio-a.png", "studio-b.png"];
  const png = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 320;
      c.height = 180;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#123db8";
      ctx.fillRect(0, 0, 200, 180);
      return c.toDataURL("image/png").split(",")[1];
    }),
    "base64",
  );
  for (const filename of media) {
    const res = await page.request.put(origin + "/api/objects?key=media%2F" + filename, {
      headers: { origin, "content-type": "image/png" },
      data: png,
    });
    assert.equal(res.status(), 200);
  }
  await page.goto(origin + "/admin/media");
  const tile = page.locator(".asset").filter({ hasText: media[0] });
  await tile.locator(".hit").dblclick();
  const studio = page.locator(".image-studio");
  await studio.getByRole("button", { name: "Edit", exact: true }).click();
  await button(page, "1:1").click();
  await studio.locator("nav").getByText("Export", { exact: true }).click();
  await studio.getByLabel("Width", { exact: true }).fill("128");
  assert.equal(await studio.getByLabel("Height", { exact: true }).inputValue(), "128");
  await button(page, "WebP").click();
  await button(page, "Save copy").click();
  await studio.locator(".studio-saved a").first().waitFor();
  await studio.getByRole("button", { name: "Close", exact: true }).click();
  const library = await (await page.request.get(origin + "/api/browse?category=media&count=1")).json();
  assert.equal(library.total, 3);
  const derivative = "studio-a_edited.webp";
  assert(library.items.some((i) => i.name === derivative));
  const exported = await page.evaluate(async (name) => {
    const im = new Image();
    im.src = "/media/" + name;
    await im.decode();
    return [im.naturalWidth, im.naturalHeight];
  }, derivative);
  assert.deepEqual(exported, [128, 128]);
  assert((await (await page.request.get(origin + "/media/" + media[0])).body()).equals(png));
  assert.equal(
    (
      await page.request.post(origin + "/api/objects/delete", {
        headers: { origin },
        data: { keys: [...media, derivative].map((name) => "media/" + name), confirm: true },
      })
    ).status(),
    200,
  );

  begin("oauth-mcp-revocation");
  await oauth(origin, page);
}

async function htmlSharing(page, origin) {
  step = "html-sharing";
  const name = "winter-demo.html";
  await page.goto(origin + "/admin/files", { waitUntil: "networkidle" });
  await page
    .locator("input[type=file][multiple]:not([accept]):not([webkitdirectory])")
    .first()
    .setInputFiles({
      name,
      mimeType: "text/html",
      buffer: Buffer.from("<h1>Winter</h1><canvas></canvas><script>document.title='Ready'</script>"),
    });
  await button(page.locator(".queue"), "Share").click();
  const dialog = page.locator(".share-dialog");
  const done = async () => {
    await button(dialog, "Done").click();
    await dialog.waitFor({ state: "detached" });
  };
  await button(dialog, "Publish interactive page and copy").waitFor();
  assert.equal(await button(dialog, "Interactive").getAttribute("aria-pressed"), "true");
  await button(dialog, "Reader").click();
  await button(dialog, "Create share link").waitFor();
  await button(dialog, "Download").click();
  await button(dialog, "Create download link and copy").waitFor();
  await button(dialog, "Interactive").click();
  await button(dialog, "Publish interactive page and copy").click();
  const address = dialog.locator(".live-link a");
  const url = await address.getAttribute("href");
  assert.match(url, /^https:\/\/pages\.example\.org\/web-[a-f0-9]{32}\/$/);
  await done();
  const changed = await page.request.put(origin + "/api/objects?key=files%2F" + name, {
    headers: { origin, "content-type": "text/html" },
    data: "<h1>Second</h1><script>document.title='Ready'</script>",
  });
  assert.equal(changed.status(), 200);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.reload({ waitUntil: "networkidle" });
  const item = page.locator(".asset, .pub").filter({ hasText: name }).first();
  await item.locator(".share-status").click();
  await button(dialog, "Update and copy").waitFor();
  assert.equal(await address.getAttribute("href"), url);
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await button(dialog, "Update and copy").click();
  await dialog.getByText("Updated at the same URL").waitFor();
  assert.equal(await address.getAttribute("href"), url);
  await done();
  await page.setViewportSize({ width: 1440, height: 900 });
  const items = (await (await page.request.get(origin + "/api/shares/publications")).json()).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].revision, 2);
  await page
    .locator("input[type=file][multiple]:not([accept]):not([webkitdirectory])")
    .first()
    .setInputFiles({
      name,
      mimeType: "text/html",
      buffer: Buffer.from("<canvas></canvas><script>document.title='Third'</script>"),
    });
  await button(page.locator(".queue"), "Share").click();
  const picker = dialog.getByLabel("Select link");
  await picker.waitFor();
  assert.equal(await picker.inputValue(), "");
  await picker.selectOption(items[0].id);
  await button(dialog, "Update and copy").click();
  await dialog.getByText("Updated at the same URL").waitFor();
  assert.equal(await address.getAttribute("href"), url);
  await done();
  await page.reload({ waitUntil: "networkidle" });
  await page
    .locator(".asset, .pub")
    .filter({ hasText: "winter-demo (2).html" })
    .first()
    .locator(".share-status")
    .click();
  assert.equal(await address.getAttribute("href"), url);
  await button(dialog, "Download").click();
  await button(dialog, "Create download link and copy").click();
  const download = await address.getAttribute("href");
  assert(download && download !== url);
  await done();
  const updatedItem = page.locator(".asset, .pub").filter({ hasText: "winter-demo (2).html" }).first();
  await updatedItem.locator(".share-status").click();
  await button(dialog, "Download").click();
  await address.waitFor();
  page.once("dialog", (d) => d.accept());
  await button(dialog, "Revoke link").click();
  await dialog.waitFor({ state: "detached" });
  const links = (await (await page.request.get(origin + "/api/shares/publications")).json()).items;
  assert(links.some((p) => p.url === download && p.status === "revoked"));
  assert(links.some((p) => p.url === url && p.status === "active"));
  step = "";
}

async function run() {
  prepare();
  const source = join(root, "source"),
    target = join(root, "target");
  migrate(source);
  const origin = await address();
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  const admin = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
  const guest = await browser.newPage({
    locale: "en-US",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  let errors = 0;
  for (const p of [admin, guest]) p.on("pageerror", () => errors++);
  await serve(origin, source, () => exercise(origin, admin, guest));
  pass();
  begin("backup");
  const workspace = resolve("scripts/workspace.mjs");
  const command = (mode, state, ...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [workspace, mode, "--local", "--config", config, "--state", state, ...args],
        { ...opts, encoding: "utf8", timeout: 120000 },
      ),
    );
  // Use the CLI's managed backups directory in the disposable workspace.
  // Canonical paths keep the check identical on macOS and Linux.
  const copy = command("backup", source);
  const archive = copy.directory;
  assert.equal(dirname(archive), join(root, "backups"));
  assert.equal(copy.files, 1);
  assert.equal(copy.bytes, bytes.length);
  pass();
  begin("recovery");
  migrate(target);
  const next = await address();
  const plan = ["--from", archive, "--digest", copy.digest, "--origin", next];
  assert.equal(command("restore", target, ...plan).mode, "dry-run");
  assert.equal(command("restore", target, ...plan, "--apply").mode, "restored");
  const counts = command("reconcile", target);
  assert.deepEqual(counts, {
    checked: 1,
    missing: 0,
    changed: 0,
    extra: 0,
    unmanaged: 0,
    system: 0,
    totalsMismatch: false,
  });
  await serve(next, target, async () => {
    assert.equal((await admin.request.get(next + "/api/session")).status(), 401);
    await login(admin, next);
    assert((await (await admin.request.get(next + "/files/" + file)).body()).equals(bytes));
    assert.equal((await guest.request.get(next + "/api/public/shares/" + file + "/content")).status(), 404);
    const grants = await (await admin.request.get(next + "/api/access")).json();
    assert.equal(grants.clients.length + grants.pats.length, 0);
    await htmlSharing(admin, next);
  });
  assert.equal(errors, 0);
  pass();
}

try {
  await run();
} catch (error) {
  // Avoid printing credential-bearing URLs, requests, local paths or user data.
  console.error("Acceptance stopped at " + stage + " " + step + " (" + error.name + ").");
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  rmSync(root, { recursive: true, force: true });
}
assert(!existsSync(root));
if (!process.exitCode) stages.push("cleanup");
// Only fixed stage IDs and an observed tool count can enter the portable result.
const result = {
  format: "acks-local-acceptance/1",
  passed: stages,
  stoppedAt: process.exitCode ? stage : null,
  tools: stages.includes("oauth-mcp-revocation") ? 30 : null,
};
console.log(JSON.stringify(result));
if (process.argv[2] === "--report") {
  const path = "acks-acceptance-" + Date.now() + ".json";
  writeFileSync(path, JSON.stringify(result, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  console.log("Local report saved:", path);
}
