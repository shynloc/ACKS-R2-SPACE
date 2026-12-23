import { z } from "zod";
import { APP_DISPLAY_NAME, APP_NAME, APP_VERSION, FEATURE_FLAGS } from "./constants";

export const zoneNameSchema = z.enum(["files", "media", "system"]);

export const objectCategorySchema = z.enum(["files", "media"]);

export const healthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.literal(APP_NAME),
  version: z.string().min(1),
  db: z.enum(["ok", "unavailable", "unbound"]),
});

export const metaResponseSchema = z.object({
  name: z.literal(APP_NAME),
  displayName: z.string().min(1),
  version: z.string().min(1),
  zones: z.object({
    files: z.string().min(1),
    media: z.string().min(1),
    system: z.string().min(1),
  }),
  features: z.object({
    adminShell: z.boolean(),
    health: z.boolean(),
    meta: z.boolean(),
    storageApi: z.boolean(),
    multipartUpload: z.boolean(),
    shares: z.boolean(),
    oauth: z.boolean(),
    mcp: z.boolean(),
  }),
});

export const objectKeySchema = z
  .string()
  .min(1)
  .refine((value) => !value.startsWith("/"), "object key must not start with /");

export const shareIdSchema = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "share id must be URL-safe");

export function parseHealthResponse(input: unknown) {
  return healthResponseSchema.parse(input);
}

export function parseMetaResponse(input: unknown) {
  return metaResponseSchema.parse(input);
}

export const defaultMetaResponse = {
  name: APP_NAME,
  displayName: APP_DISPLAY_NAME,
  version: APP_VERSION,
  zones: {
    files: "files/",
    media: "media/",
    system: "_system/",
  },
  features: { ...FEATURE_FLAGS },
} as const;
