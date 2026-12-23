export const APP_NAME = "acks-r2-space";
export const APP_DISPLAY_NAME = "ACKS R2 SPACE";
export const APP_VERSION = "0.1.0";

export const DEFAULT_FILES_PREFIX = "files/";
export const DEFAULT_MEDIA_PREFIX = "media/";
export const DEFAULT_SYSTEM_PREFIX = "_system/";

export const ZONE_PREFIXES = {
  files: DEFAULT_FILES_PREFIX,
  media: DEFAULT_MEDIA_PREFIX,
  system: DEFAULT_SYSTEM_PREFIX,
} as const;

export type ZoneName = keyof typeof ZONE_PREFIXES;

export const FEATURE_FLAGS = {
  adminShell: true,
  health: true,
  meta: true,
  storageApi: true,
  multipartUpload: true,
  shares: true,
  oauth: true,
  mcp: true,
} as const;

export type FeatureFlags = typeof FEATURE_FLAGS;
