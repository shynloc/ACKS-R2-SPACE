import { expect, it } from "vitest";
import { clients, installCommand, checkDiscovery } from "../web/src/lib/connection";
const origin = "https://cloud.example.net";
it("keeps setup commands on the selected origin and out of credential workflows", () => {
  const commands = clients.map((client) => installCommand(client, origin));
  expect(commands).toEqual(
    [
      "codex mcp add acks_space --url ",
      "claude mcp add --transport http acks_space ",
      "hermes mcp add acks_space --url ",
      "grok mcp add --transport http acks_space ",
    ].map((cmd, i) => cmd + origin + "/mcp" + (i === 2 ? " --auth oauth" : "")),
  );
  expect(() => installCommand("Codex", origin + "/?token=private")).toThrow();
});
it("checks anonymous protection, issuer, DCR and PKCE without sending any credentials", async () => {
  const probe = (status: number, issuer = origin, methods = ["S256"]) =>
    checkDiscovery(origin, async (url, options) => {
      expect(options?.credentials).toBe("omit");
      if (url === origin + "/mcp")
        return new Response(null, {
          status,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp"',
          },
        });
      if (String(url).includes("protected-resource"))
        return Response.json({ resource: origin + "/mcp", authorization_servers: [origin] });
      return Response.json({
        issuer,
        token_endpoint: origin + "/token",
        registration_endpoint: origin + "/register",
        authorization_endpoint: origin + "/authorize",
        code_challenge_methods_supported: methods,
      });
    });
  expect(await probe(401)).toBe(true);
  expect(await probe(200)).toBe(false);
  expect(await probe(401, "https://different.example.org")).toBe(false);
  expect(await probe(401, origin, ["plain"])).toBe(false);
});
