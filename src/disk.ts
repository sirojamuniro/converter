import { statfs } from "node:fs/promises";

// Returns free bytes available in the filesystem holding `path`.
export async function freeBytes(path: string): Promise<number> {
  const s = await statfs(path);
  return s.bavail * s.bsize;
}
