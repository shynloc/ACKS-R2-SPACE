import { z } from "zod";
export const MAX_FILE_MIB = 4096;

const origin = z
  .url()
  .refine(
    (value) =>
      /^(https:\/\/[a-zA-Z0-9.-]+|http:\/\/(localhost|127\.0\.0\.1|\[::1\]))(:[0-9]+)?$/.test(value) &&
      !/\.example\.com(:\d+)?$/i.test(value),
    "请使用实际 HTTPS 源地址，不带路径。仅本机允许 HTTP。",
  );
function hostname(origin: string) {
  return origin
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}
const prefix = z.string().regex(/^[a-zA-Z0-9_-]{1,64}\/$/, "前缀只含字母、数字、下划线或短横线，以 / 结尾。");
// The two public identity fields are optional for existing instances.
export const brandSchema = z.object({
  siteName: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[^\x00-\x1f\x7f]*$/)
    .optional(),
  siteLogo: z
    .string()
    .max(24000)
    .regex(/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+={0,2}$/)
    .optional(),
});
export type SiteBrand = z.infer<typeof brandSchema>;
export function importDomains(raw: string | undefined) {
  return [
    ...new Set(
      (raw ?? "")
        .toLowerCase()
        .split(/[，,\s]+/)
        .filter(Boolean),
    ),
  ];
}
export function publicHost(host: string) {
  return (
    host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
    !/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|invalid|onion|test)$/.test(host)
  );
}
const imports = z
  .string()
  .max(4096)
  .refine((raw) => {
    const hosts = importDomains(raw);
    return hosts.length <= 32 && hosts.every(publicHost);
  }, "请填写最多 32 个完整的公网主机名，不含 IP、通配符、端口或路径。")
  .transform((raw) => importDomains(raw).join(",") || undefined);
export const mediaPolicySchema = z
  .strictObject({
    mode: z.enum(["public", "hosts", "signed"]).default("public"),
    hosts: imports.optional(),
    allowEmptyReferer: z.boolean().default(true),
    cacheSeconds: z.int().min(0).max(86400).default(300),
    linkSeconds: z.int().min(60).max(2592000).default(86400),
    agentEnabled: z.boolean().default(true),
    uploadSeconds: z.int().min(30).max(600).default(300),
    uploadMiB: z.int().min(1).max(20).default(20),
  })
  .refine((p) => p.mode !== "hosts" || !!p.hosts, "请填写允许引用图片的网站域名。");
export type MediaPolicy = z.infer<typeof mediaPolicySchema>;
export const defaultMediaPolicy = mediaPolicySchema.parse({});

export const instanceSchema = z
  .strictObject({
    ...brandSchema.shape,
    mediaPolicy: mediaPolicySchema.optional(),
    importHosts: imports.optional(),
    maxFileMiB: z.int().min(1).max(MAX_FILE_MIB).optional(),
    publicBaseUrl: origin,
    previewBaseUrl: z.union([origin, z.literal("")]),
    filesPrefix: prefix,
    mediaPrefix: prefix,
    systemPrefix: prefix,
  })
  .refine(
    (data) => new Set([data.filesPrefix, data.mediaPrefix, data.systemPrefix]).size === 3,
    "三个存储前缀不能相同。",
  )
  .refine(
    (data) => hostname(data.publicBaseUrl) !== hostname(data.previewBaseUrl),
    "预览地址必须独立于工作台。",
  );
export type InstanceConfig = z.infer<typeof instanceSchema>;
export type SettingsState = {
  config: InstanceConfig;
  source: "manual" | "cli" | null;
  verifiedAt: number | null;
  r2Bound: boolean;
  locked: boolean;
  deploymentImports?: string;
  previewEnabled?: boolean;
};

// A fixed-size, flattened crop. No source pixels in instance settings or visitor metadata.
export const TICKET_WIDTH = 992;
export const TICKET_HEIGHT = 421;
export const TICKET_MAX_BYTES = 768 * 1024;
