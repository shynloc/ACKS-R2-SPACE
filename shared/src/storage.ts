export type Category = "files" | "media";

export interface StorageItem {
  key: string;
  category: Category;
  name: string;
  parent_prefix: string;
  content_type: string | null;
  size: number;
  etag: string | null;
  is_folder: 0 | 1;
  starred?: number;
  count?: number;
  created_at: number;
  updated_at: number;
}

export interface ObjectPage {
  total?: number;
  items: StorageItem[];
  cursor: string | null;
}

export const CHUNK_BYTES = 48 * 1024;
export const MAX_CHUNKS = 900;
export const DIRECT_BYTES = 20 * 1024 * 1024;

// Product safety limits, not the R2 object limit. Copy/rollback still use one PUT.
export const MIB = 1024 * 1024;
export const DEFAULT_FILE_MIB = 1024;
export const R2_PART_BYTES = 8 * MIB;
export const MCP_CHUNK_BYTES = MIB / 2;
