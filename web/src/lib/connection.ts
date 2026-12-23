export const clients = ["Codex", "Claude Code", "Hermes", "Grok"] as const;
export function installCommand(client: (typeof clients)[number], origin: string) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    !["http:", "https:"].includes(url.protocol) ||
    !/^[a-zA-Z0-9.:\[\]-]+$/.test(url.host)
  )
    throw Error("Invalid workspace origin");
  const endpoint = origin + "/mcp";
  return {
    Codex: "codex mcp add acks_space --url " + endpoint,
    "Claude Code": "claude mcp add --transport http acks_space " + endpoint,
    Hermes: "hermes mcp add acks_space --url " + endpoint + " --auth oauth",
    Grok: "grok mcp add --transport http acks_space " + endpoint,
  }[client];
}
export async function checkDiscovery(origin: string, get = fetch) {
  const [resource, server, anonymous] = await Promise.all(
    ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/mcp"].map(
      (path) =>
        get(origin + path, {
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        }),
    ),
  );
  if (
    !resource.ok ||
    !server.ok ||
    anonymous.status !== 401 ||
    !anonymous.headers.get("www-authenticate")?.includes(origin + "/.well-known/oauth-protected-resource")
  )
    return false;
  const metadata = await resource.json(),
    auth = await server.json();
  return (
    metadata.resource === origin + "/mcp" &&
    metadata.authorization_servers?.includes(origin) &&
    auth.issuer === origin &&
    auth.authorization_endpoint === origin + "/authorize" &&
    auth.token_endpoint === origin + "/token" &&
    auth.registration_endpoint === origin + "/register" &&
    auth.code_challenge_methods_supported?.includes("S256") === true
  );
}
