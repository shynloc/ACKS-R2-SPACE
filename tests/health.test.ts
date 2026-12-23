import { expect, it } from "vitest";
import { app } from "../worker/src/index";

it("fails closed with missing runtime secrets before accessing bindings", async () => {
  const env = {} as Env;
  for (const path of [
    "/api/health",
    "/api/meta",
    "/api/session",
    "/api/stats",
    "/files/private",
    "/api/shares",
  ]) {
    expect((await app.request(path, {}, env)).status).toBe(401);
  }
  for (const path of ["/", "/admin/files", "/admin/settings", "/index.html"]) {
    const res = await app.request(path, {}, env);
    expect(res.headers.get("location")).toBe("/admin/login");
  }
  const page = await app.request("/admin/login", {}, env);
  expect(await page.text()).toContain("工作台已锁定");
  const res = await app.request(
    "/api/login",
    { method: "POST", headers: { origin: "http://localhost" } },
    env,
  );
  expect(res.status).toBe(503);
  expect(res.headers.get("set-cookie")).toBeNull();
});

it("serves public SPA resources and fails closed when the share database is unavailable", async () => {
  const env = { ASSETS: { fetch: (r: Request) => new Response(new URL(r.url).pathname) } } as unknown as Env;
  for (const path of ["/assets/test.js", "/icons/test.svg", "/manifest.webmanifest"]) {
    const res = await app.request(path, {}, env);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(path);
    expect((await app.request(path, { method: "HEAD" }, env)).status).toBe(200);
  }
  for (const path of ["/s/example", "/media/private", "/api/public/shares/unknown"]) {
    const res = await app.request(path, {}, env);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "unavailable" });
  }
});

it("authorizes only the nonce-bound login enhancement and retains the native POST form", async () => {
  const get = () => app.request("/admin/login", {}, {} as Env);
  const page = await get();
  const html = await page.text();
  const nonce = html.match(/<script nonce="([^"]+)"/)?.[1];
  expect(nonce).toBeTruthy();
  expect(page.headers.get("content-security-policy")).toContain("script-src 'nonce-" + nonce + "'");
  expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
  expect(html).toContain('method="post" action="/api/login"');
  expect((await get()).headers.get("content-security-policy")).not.toContain(nonce);
});
