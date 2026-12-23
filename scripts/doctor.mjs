import { pathToFileURL } from "node:url";

// Public readiness checks only. Never send administrator credentials or
// follow a redirect to another origin. Run the binding self-test in Settings.
export async function doctor(input, get = fetch) {
  const url = new URL(input);
  if (
    url.origin !== input ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
  )
    throw new Error("请填写工作台 HTTPS 源地址，不带路径或凭据。本机可以使用 HTTP。");
  const base = url.origin;
  const checks = [
    [
      "/admin/login",
      200,
      async (r) => {
        const body = await r.text();
        return (
          body.includes('action="/api/login"') &&
          !body.includes("管理员密钥尚未配置") &&
          !body.includes("Workspace locked.")
        );
      },
    ],
    ["/admin/files", 303, (r) => new URL(r.headers.get("location"), base).href === base + "/admin/login"],
    ["/api/session", 401],
    ["/api/objects", 401],
    [
      "/mcp",
      401,
      (r) => r.headers.get("www-authenticate")?.includes(base + "/.well-known/oauth-protected-resource"),
    ],
    [
      "/.well-known/oauth-protected-resource/mcp",
      200,
      async (r) => {
        const data = await r.json();
        return data.resource === base + "/mcp" && data.authorization_servers?.includes(base);
      },
    ],
    [
      "/.well-known/oauth-authorization-server",
      200,
      async (r) => {
        const data = await r.json();
        return (
          data.issuer === base &&
          data.authorization_endpoint === base + "/authorize" &&
          data.token_endpoint === base + "/token" &&
          data.registration_endpoint === base + "/register" &&
          data.revocation_endpoint === base + "/revoke" &&
          data.code_challenge_methods_supported?.includes("S256")
        );
      },
    ],
  ];
  const result = [];
  for (const [path, expected, verify] of checks) {
    try {
      const res = await get(base + path, {
        redirect: "manual",
        credentials: "omit",
        signal: AbortSignal.timeout(12000),
      });
      const ok = res.status === expected && (!verify || !!(await verify(res)));
      if (!res.bodyUsed) await res.body?.cancel();
      result.push({ path, expected, received: res.status, ok });
    } catch {
      result.push({ path, expected, received: "网络或响应异常", ok: false });
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const results = await doctor(process.argv[2] || "http://127.0.0.1:8787");
    for (const r of results)
      console.log(
        r.ok ? "通过" : "失败",
        r.path,
        r.received,
        r.ok ? "" : "期望 HTTP " + r.expected + " 且响应内容匹配",
      );
    if (results.some((r) => !r.ok)) process.exitCode = 1;
  } catch (e) {
    console.error(e instanceof TypeError ? "请输入有效的工作台地址。" : e.message);
    process.exitCode = 1;
  }
}
