/**
 * A project's workspace: the repo's pm/ folder (the PM's drafts) plus the sync base manifest, stored in a Vercel
 * Drive that belongs to one user and one project.
 *
 * A Drive allows one read-write mount at a time, so each (user, project) gets one named, persistent Vercel Sandbox
 * that holds the Drive mounted at /drive. The agent's tools and the Sync panel both run their file operations
 * through that sandbox, so separate chats on the same project never fight over the mount.
 *
 * Every write goes through checkPmWrite: nothing outside pm/ can be written, whatever the caller asks for.
 */
import { createHash } from "node:crypto";
import { checkPmWrite } from "./paths";
import { gitBlobSha, type BaseManifest, type FileShas } from "./sync";

export interface Workspace {
  /** git blob sha of every file under pm/ in the Drive. */
  list(): Promise<FileShas>;
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, content: Uint8Array | string): Promise<string>;
  remove(path: string): Promise<void>;
  readBase(): Promise<BaseManifest | null>;
  writeBase(base: BaseManifest): Promise<void>;
}

function guarded(path: string): string {
  const g = checkPmWrite(path);
  if (!g.allowed || !g.path) throw new Error(g.reason ?? "Not allowed.");
  return g.path;
}

const toBytes = (c: Uint8Array | string) => (typeof c === "string" ? new TextEncoder().encode(c) : c);

/** In-memory workspace for tests and local development without Vercel credentials. */
export class MemoryWorkspace implements Workspace {
  files = new Map<string, Uint8Array>();
  base: BaseManifest | null = null;
  async list(): Promise<FileShas> {
    return Object.fromEntries([...this.files].map(([p, b]) => [p, gitBlobSha(b)]));
  }
  async read(path: string) {
    return this.files.get(path) ?? null;
  }
  async write(path: string, content: Uint8Array | string) {
    const p = guarded(path);
    this.files.set(p, toBytes(content));
    return p;
  }
  async remove(path: string) {
    this.files.delete(guarded(path));
  }
  async readBase() {
    return this.base;
  }
  async writeBase(base: BaseManifest) {
    this.base = structuredClone(base);
  }
}

/** Opaque, stable Drive and sandbox name for one user and one project (max 64 chars, [A-Za-z0-9_-]). */
export function workspaceName(userId: string, owner: string, repo: string): string {
  const digest = createHash("sha256").update(JSON.stringify(["pm-hub", userId, owner.toLowerCase(), repo.toLowerCase()])).digest("hex");
  return `pmhub-${digest.slice(0, 40)}`;
}

export const DRIVE_MOUNT = "/drive";
const REPO_DIR = `${DRIVE_MOUNT}/repo`;
const BASE_FILE = `${DRIVE_MOUNT}/.pmhub/base.json`;
export const WORKSPACE_REGION = "iad1";

/** Node script run inside the workspace sandbox to hash every pm/ file in one round trip. */
const LIST_SCRIPT = `
const fs=require('fs'),p=require('path'),c=require('crypto');
const root=${JSON.stringify(REPO_DIR)};const out={};
function walk(d){let es=[];try{es=fs.readdirSync(d,{withFileTypes:true})}catch{return}
for(const e of es){const f=p.join(d,e.name);if(e.isDirectory())walk(f);else if(e.isFile()){const b=fs.readFileSync(f);
out[p.relative(root,f).split(p.sep).join('/')]=c.createHash('sha1').update('blob '+b.length+'\\0').update(b).digest('hex')}}}
walk(p.join(root,'pm'));process.stdout.write(JSON.stringify(out));`;

type SandboxLike = {
  runCommand(cmd: string, args: string[]): Promise<{ exitCode: number; stdout(): Promise<string>; stderr(): Promise<string> }>;
  writeFiles(files: { path: string; content: Buffer }[]): Promise<void>;
  readFileToBuffer(file: { path: string }): Promise<Buffer | null>;
};

/** Workspace backed by a Drive mounted in a named, persistent Vercel Sandbox. */
export class DriveWorkspace implements Workspace {
  private sandboxPromise?: Promise<SandboxLike>;
  constructor(
    readonly name: string,
    private readonly credentials: { token?: string; teamId?: string; projectId?: string } = {},
  ) {}

  private sandbox(): Promise<SandboxLike> {
    this.sandboxPromise ??= (async () => {
      const { Drive, Sandbox } = await import("@vercel/sandbox");
      const drive = await Drive.getOrCreate({ name: this.name, region: WORKSPACE_REGION, ...this.credentials } as never);
      const sb = await Sandbox.getOrCreate({
        name: this.name,
        region: WORKSPACE_REGION,
        persistent: true,
        timeout: 10 * 60 * 1000,
        mounts: { [DRIVE_MOUNT]: drive },
        // The workspace sandbox never needs the internet: GitHub is called from the app, not from here.
        networkPolicy: "deny-all",
        ...this.credentials,
      } as never);
      return sb as unknown as SandboxLike;
    })();
    this.sandboxPromise.catch(() => (this.sandboxPromise = undefined));
    return this.sandboxPromise;
  }

  private async run(args: string[]): Promise<string> {
    const sb = await this.sandbox();
    const r = await sb.runCommand(args[0], args.slice(1));
    if (r.exitCode !== 0) throw new Error(`Workspace command failed: ${(await r.stderr()).slice(0, 300)}`);
    return r.stdout();
  }

  async list(): Promise<FileShas> {
    const out = await this.run(["node", "-e", LIST_SCRIPT]);
    return JSON.parse(out || "{}") as FileShas;
  }

  async read(path: string): Promise<Uint8Array | null> {
    const g = checkPmWrite(path); // reads are limited to pm/ too
    if (!g.allowed || !g.path) return null;
    const sb = await this.sandbox();
    const buf = await sb.readFileToBuffer({ path: `${REPO_DIR}/${g.path}` });
    return buf ? new Uint8Array(buf) : null;
  }

  async write(path: string, content: Uint8Array | string): Promise<string> {
    const p = guarded(path);
    const sb = await this.sandbox();
    await sb.writeFiles([{ path: `${REPO_DIR}/${p}`, content: Buffer.from(toBytes(content)) }]);
    return p;
  }

  async remove(path: string): Promise<void> {
    const p = guarded(path);
    await this.run(["rm", "-f", "--", `${REPO_DIR}/${p}`]);
    // tidy empty folders, never above pm/
    await this.run(["sh", "-c", `find ${REPO_DIR}/pm -mindepth 1 -type d -empty -delete 2>/dev/null || true`]);
  }

  async readBase(): Promise<BaseManifest | null> {
    const sb = await this.sandbox();
    const buf = await sb.readFileToBuffer({ path: BASE_FILE });
    return buf ? (JSON.parse(buf.toString("utf8")) as BaseManifest) : null;
  }

  async writeBase(base: BaseManifest): Promise<void> {
    const sb = await this.sandbox();
    await sb.writeFiles([{ path: BASE_FILE, content: Buffer.from(JSON.stringify(base)) }]);
  }
}
