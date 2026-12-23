import { DIRECT_BYTES, MCP_CHUNK_BYTES, MIB, R2_PART_BYTES } from "./storage";

export const MCP_DIRECT_BYTES = MIB;
export type TransferEstimate = { calls: number; classA: number; classB: number; parts: number };

// One new file in an existing folder. No overwrites, retries, downloads,
// metadata refreshes or setup calls. The client's file read is local.
export function transferEstimate(bytes: number, via: "browser" | "mcp"): TransferEstimate {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new RangeError("Invalid byte count");
  const direct = via === "browser" ? DIRECT_BYTES : MCP_DIRECT_BYTES;
  if (bytes <= direct) return { calls: 1, classA: 1, classB: 0, parts: 0 };
  const parts = Math.ceil(bytes / R2_PART_BYTES);
  const messages = via === "mcp" ? Math.ceil(bytes / MCP_CHUNK_BYTES) : parts;
  // The last message of each group is fed straight into R2. Earlier
  // messages each need one temporary PUT and one read before uploadPart.
  return { calls: messages + 2, classA: messages + 2, classB: messages - parts, parts };
}
