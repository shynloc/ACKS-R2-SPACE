import {
  DEFAULT_FILES_PREFIX,
  DEFAULT_MEDIA_PREFIX,
  DEFAULT_SYSTEM_PREFIX,
  type ZoneName,
} from "./constants";

export type ZonePrefixes = {
  files: string;
  media: string;
  system: string;
};

export const DEFAULT_ZONE_PREFIXES: ZonePrefixes = {
  files: DEFAULT_FILES_PREFIX,
  media: DEFAULT_MEDIA_PREFIX,
  system: DEFAULT_SYSTEM_PREFIX,
};

export function normalizePrefix(prefix: string): string {
  const trimmed = prefix.trim().replace(/^\/+/, "");
  if (!trimmed) return "";
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function categoryFromKey(
  key: string,
  prefixes: ZonePrefixes = DEFAULT_ZONE_PREFIXES,
): ZoneName | null {
  const normalized = key.replace(/^\/+/, "");
  if (normalized.startsWith(prefixes.files)) return "files";
  if (normalized.startsWith(prefixes.media)) return "media";
  if (normalized.startsWith(prefixes.system)) return "system";
  return null;
}

export function isPublicObjectKey(
  key: string,
  prefixes: ZonePrefixes = DEFAULT_ZONE_PREFIXES,
): boolean {
  const category = categoryFromKey(key, prefixes);
  return category === "files" || category === "media";
}

export function joinObjectKey(prefix: string, name: string): string {
  const base = normalizePrefix(prefix);
  const leaf = name.replace(/^\/+/, "").replace(/\/+$/, "");
  return `${base}${leaf}`;
}

export function parentPrefix(key: string): string {
  const normalized = key.replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  if (index < 0) return "";
  return normalized.slice(0, index + 1);
}

export function objectName(key: string): string {
  const normalized = key.replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  return index < 0 ? normalized : normalized.slice(index + 1);
}
