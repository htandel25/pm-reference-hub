import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store } from './core/server/store.js';
import { setPmRoot } from './core/server/pmPaths.js';
import type { Project } from './core/shared/types.js';
import { DEFAULT_ROOT, isRole, type RoleName } from './folders.js';

/**
 * The connector's own data folder: %APPDATA%\project-context on Windows, ~/Library/Application Support/
 * project-context on a Mac. Deliberately not PM Hub's folder: PM Hub's light copies only check out pm/,
 * these check out the context root, and one copy can't be both.
 */
export function defaultDataDir(): string {
  if (process.env.PROJECT_CONTEXT_DATA_DIR) return path.resolve(process.env.PROJECT_CONTEXT_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'project-context');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'project-context');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'project-context');
}

export interface ConnectorState {
  /** The project connected last ("owner__repo"). */
  projectId?: string;
  /** Context root per project, e.g. "project-context". */
  roots: Record<string, string>;
  /** The person's role per project. */
  roles: Record<string, RoleName>;
  /** GitHub account (Git Credential Manager login) that can reach each project. */
  accounts: Record<string, string>;
}

/** A clean repo-relative folder for the context root: "Project Context/" -> "project-context". No "..", no .git. */
export function cleanRoot(input: string | undefined): string {
  const parts = (input ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map((p) =>
      p
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .replace(/[.-]+$/, ''), // Windows ignores trailing dots: ".git." is .git
    )
    .filter((p) => p && p !== '.' && p !== '..' && !/^\.+$/.test(p));
  if (parts.some((p) => p === '.git' || p.startsWith('.git'))) return DEFAULT_ROOT;
  return parts.join('/') || DEFAULT_ROOT;
}

export class Connector {
  readonly store: Store;
  private readonly file: string;
  state: ConnectorState;

  constructor(dataDir = defaultDataDir()) {
    this.store = new Store(dataDir);
    this.file = path.join(this.store.dataDir, 'connector.json');
    this.state = { roots: {}, roles: {}, accounts: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<ConnectorState>;
      const roles = Object.fromEntries(Object.entries(raw.roles ?? {}).filter(([, r]) => isRole(r))) as Record<string, RoleName>;
      this.state = { projectId: raw.projectId, roots: raw.roots ?? {}, roles, accounts: raw.accounts ?? {} };
    } catch {
      /* first run */
    }
  }

  async save(): Promise<void> {
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    await fsp.rename(tmp, this.file);
  }

  /** The connected project, if its folder is still on this computer. Points the write guard at its context root. */
  current(): Project | undefined {
    const id = this.state.projectId;
    if (!id) return undefined;
    const p = this.store.getProject(id);
    if (!p || !fs.existsSync(path.join(p.path, '.git'))) return undefined;
    setPmRoot(this.root(id));
    return p;
  }

  private queue: Promise<unknown> = Promise.resolve();

  /**
   * Run tool calls one at a time. The shared PM Hub code reads the context root from one module-wide
   * setting (setPmRoot), so two calls for different projects must never interleave: a push could
   * otherwise stage another project's root.
   */
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  root(projectId: string): string {
    return cleanRoot(this.state.roots[projectId]);
  }

  role(projectId: string): RoleName | undefined {
    return this.state.roles[projectId];
  }

  account(projectId?: string): string | undefined {
    return (projectId && this.state.accounts[projectId]) || undefined;
  }
}
