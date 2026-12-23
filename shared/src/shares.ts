import type { SiteBrand } from "./setup";
export type ShareStatus = "active" | "expired" | "revoked";
export type PreviewType = "image" | "video" | "audio" | "text" | "pdf" | null;
export type SharedFile = {
  kind?: "file" | "folder";
  name: string;
  size: number;
  contentType: string;
  requiresPassword: boolean;
  allowDownload: boolean;
  expiresAt: number | null;
  preview: PreviewType;
  canPreview: boolean;
};
export type Share = SharedFile & {
  id: string;
  key: string;
  url: string;
  status: ShareStatus;
  note: string;
  accessCount: number;
  downloadCount: number;
  createdAt: number;
  updatedAt: number;
};
export type VisitorInfo = SharedFile & {
  members?: (SharedFile & { entry: string; htmlPreview?: boolean })[];
  unlocked: boolean;
  htmlPreview?: boolean;
  brand: SiteBrand;
};
export type ShareChanges = {
  members?: { key: string; etag: string }[];
  password?: string | null;
  expiresAt?: number | null;
  expiresInDays?: 1 | 7 | 30;
  allowDownload?: boolean;
  note?: string;
  status?: "active" | "revoked";
};
