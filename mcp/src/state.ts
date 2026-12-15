import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Store } from '../../app/src/server/store.js';
import type { Project } from '../../app/src/shared/types.js';

/**
 * What the connector remembers between chats, next to the PM Hub app's own files
 * (%APPDATA%\pm-hub on Windows, ~/Library/Application Support/pm-hub on a Mac). Projects themselves
 * live in the app's projects.json and projects folder, so the app, the Claude Code plugin and this
 * connector all share one light copy per repo.
 */
export interface ConnectorState {
  /** The project the PM connected last ("owner__repo"). */
  projectId?: string;
  /** Subfolder of pm/ the PM asked to work in ("hub-test"), per project. Empty means pm/ itself. */
  folders: Record<string, string>;
  /** GitHub account (Git Credential Manager login) that can reach each project. */
  accounts: Record<string, string>;
}

export class Connector {
  readonly store: Store;
  private readonly file: string;
  state: ConnectorState;

  constructor(dataDir?: string) {
    this.store = new Store(dataDir);
    this.file = path.join(this.store.dataDir, 'connector.json');
    this.state = { folders: {}, accounts: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<ConnectorState>;
      this.state = { projectId: raw.projectId, folders: raw.folders ?? {}, accounts: raw.accounts ?? {} };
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

  /** The connected project, if its folder is still on this computer. */
  current(): Project | undefined {
    const id = this.state.projectId;
    if (!id) return undefined;
    const p = this.store.getProject(id);
    return p && fs.existsSync(path.join(p.path, '.git')) ? p : undefined;
  }

  folder(projectId: string): string {
    return this.state.folders[projectId] ?? '';
  }

  account(projectId?: string): string | undefined {
    return (projectId && this.state.accounts[projectId]) || this.store.readSettings().githubAccount;
  }
}
