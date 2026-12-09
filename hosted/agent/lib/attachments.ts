/** Reading files the PM attached. eve copies them into the session sandbox under .eve/attachments/<hash>/<name>. */
import { posix } from "node:path";

export const ATTACHMENTS_DIR = ".eve/attachments/";

/** Accepts the path from the "Attached file …" label, absolute or relative. Returns the workspace-relative path or null. */
export function attachmentPath(input: string): string | null {
  let p = input.trim().replace(/\\/g, "/");
  const i = p.indexOf(ATTACHMENTS_DIR);
  if (i < 0) return null;
  p = posix.normalize(p.slice(i));
  if (!p.startsWith(ATTACHMENTS_DIR) || p.split("/").includes("..")) return null;
  return p;
}

interface SandboxReader {
  readBinaryFile(opts: { path: string; signal?: AbortSignal }): PromiseLike<Uint8Array | null>;
}

export async function readAttachment(
  sandbox: SandboxReader,
  input: string,
  signal?: AbortSignal,
): Promise<{ path: string; name: string; bytes: Uint8Array }> {
  const p = attachmentPath(input);
  if (!p) throw new Error(`"${input}" isn't an attachment. Use the path from the "Attached file" label, under ${ATTACHMENTS_DIR}.`);
  const bytes = await sandbox.readBinaryFile({ path: p, signal });
  if (!bytes) throw new Error(`The attachment ${p} is no longer available. Ask the PM to attach it again.`);
  return { path: p, name: posix.basename(p), bytes };
}
