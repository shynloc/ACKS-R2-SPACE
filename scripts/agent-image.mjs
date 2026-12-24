// Local companion. Only the host configures the origin, approved directory and authentication.
import { open, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

class LocalError extends Error {}
function trustedBase(origin) {
  const base = new URL(origin);
  if (
    ![base.origin, base.origin + "/"].includes(origin) ||
    (base.protocol !== "https:" &&
      !(base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)))
  )
    throw new LocalError("Use the trusted HTTPS workspace origin without a path.");
  return base.origin;
}
async function readImage(root, path) {
  if (!isAbsolute(root) || !path || isAbsolute(path))
    throw new LocalError("Use a path relative to the approved directory.");
  const dir = await realpath(root);
  const file = await realpath(resolve(dir, path));
  const rel = relative(dir, file);
  if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
    throw new LocalError("Outside approved directory.");
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 8 || stat.size > 20 * 1024 * 1024)
      throw new LocalError("Expected a regular file up to 20 MiB.");
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new LocalError("Incomplete file read.");
      offset += bytesRead;
    }
    return data;
  } finally {
    await handle.close();
  }
}

export function makeUploader({ client, origin, root }) {
  const base = trustedBase(origin);
  return async function uploadLocalImage({ path, folder, filename }) {
    const bytes = await readImage(root, path);
    const type =
      bytes.subarray(0, 3).toString("hex") === "ffd8ff"
        ? "image/jpeg"
        : bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
          ? "image/png"
          : null;
    if (!type) throw new LocalError("Expected JPEG or PNG.");
    const result = await client.callTool({
      name: "prepare_media_upload",
      arguments: {
        filename: filename ?? basename(path),
        folder,
        content_type: type,
        size_bytes: bytes.length,
      },
    });
    const grant = JSON.parse(result.content[0].text);
    if (result.isError) throw new LocalError("Preparation failed: " + grant.code);
    if (
      !/^[a-f0-9-]{36}$/.test(grant.upload_id) ||
      grant.upload_url !== base + "/api/agent/uploads/" + grant.upload_id ||
      !/^Bearer put_[a-f0-9]{64}$/.test(grant.headers?.Authorization) ||
      grant.headers["Content-Type"] !== type ||
      grant.method !== "PUT"
    )
      throw new LocalError("Unexpected upload grant.");
    const options = { redirect: "error", credentials: "omit", referrerPolicy: "no-referrer" };
    try {
      const res = await fetch(grant.upload_url, {
        ...options,
        method: "PUT",
        body: bytes,
        signal: AbortSignal.timeout(120000),
        headers: { authorization: grant.headers.Authorization, "content-type": type },
      });
      const out = await res.json();
      if (!res.ok) throw new LocalError("Upload failed: " + out.code);
      const target = new URL(out.direct_url);
      if (
        target.origin !== base ||
        !target.pathname.startsWith("/media/") ||
        out.key !== grant.key ||
        out.content_type !== type ||
        out.size_bytes !== bytes.length
      )
        throw Error();
      if (!out.anonymous_fetch)
        throw new LocalError("Uploaded, but anonymous reads are restricted: " + out.key);
      const check = await fetch(target, {
        ...options,
        signal: AbortSignal.timeout(30000),
        headers: { "user-agent": "Space-Media-Check/1.0" },
      });
      if (
        check.status !== 200 ||
        check.headers.get("content-type")?.split(";")[0] !== type ||
        !Buffer.from(await check.arrayBuffer()).equals(bytes)
      )
        throw Error();
      return {
        key: out.key,
        direct_url: target.href,
        public: out.public,
        visibility: out.visibility,
        content_type: type,
        size_bytes: bytes.length,
        expires_at: out.expires_at,
        verified: true,
      };
    } catch (e) {
      if (e instanceof LocalError) throw e;
      throw new LocalError(
        "Upload or public readback uncertain. Check get_info before retrying: " + grant.key,
      );
    }
  };
}

const describe = (e) =>
  e instanceof LocalError ? e.message : "Check the image path, workspace connection and authorization.";
async function run() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      stdio: { type: "boolean" },
      help: { type: "boolean" },
      folder: { type: "string" },
      filename: { type: "string" },
    },
  });
  if (v.help) {
    console.log(
      "Set SPACE_ORIGIN, SPACE_IMAGE_ROOT and SPACE_MCP_TOKEN securely. Public upload: npm run --silent agent:image -- cover.jpg [--folder articles] [--filename cover.jpg]. MCP: node scripts/agent-image.mjs --stdio",
    );
    return;
  }
  if ((v.stdio ? 0 : 1) !== positionals.length)
    throw new LocalError("Pass one relative path, or --stdio without a path.");
  const { SPACE_ORIGIN, SPACE_MCP_TOKEN: token, SPACE_IMAGE_ROOT: root } = process.env;
  if (!SPACE_ORIGIN || !root || !isAbsolute(root) || !token)
    throw new LocalError("Set SPACE_ORIGIN, absolute SPACE_IMAGE_ROOT and SPACE_MCP_TOKEN.");
  const origin = trustedBase(SPACE_ORIGIN);
  const client = new Client({ name: "space-image-helper", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers: { authorization: "Bearer " + token }, redirect: "error" },
      fetch: (url, init) => {
        if (new URL(url).origin !== origin) throw Error();
        return fetch(url, { ...init, redirect: "error" });
      },
    }),
  );
  const upload = makeUploader({ client, origin, root });
  if (!v.stdio) {
    try {
      console.log(
        JSON.stringify(await upload({ path: positionals[0], folder: v.folder, filename: v.filename })),
      );
    } finally {
      await client.close();
    }
    return;
  }
  const server = new McpServer({ name: "space-local-images", version: "1.0.0" });
  server.registerTool(
    "upload_local_image",
    {
      description:
        "Upload one approved JPEG or PNG from the configured image directory to SPACE media and verify the direct URL. Public by default. Use a relative path.",
      inputSchema: {
        path: z.string().min(1),
        folder: z.string().optional(),
        filename: z.string().optional(),
      },
    },
    async (args) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await upload(args)) }] };
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: describe(e) }] };
      }
    },
  );
  server.server.onclose = () => void client.close();
  await server.connect(new StdioServerTransport());
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run().catch((e) => {
    console.error(describe(e));
    process.exitCode = 1;
  });
