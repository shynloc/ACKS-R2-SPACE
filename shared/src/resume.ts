import type { Category } from "./storage";

export type ResumableUpload = {
  upload_id: string;
  key: string;
  category: Category;
  total_size: number;
  received_bytes: number;
  next_index: number;
  chunk_bytes: number;
  expires_at: number;
};

export async function partDigest(
  bytes: ArrayBuffer,
  subtle: { digest(algorithm: string, bytes: ArrayBuffer): Promise<ArrayBuffer> },
) {
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}
