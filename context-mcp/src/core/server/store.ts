// Copied from app/src/server/store.ts in pm-reference-hub by context-mcp/scripts/sync-from-app.mjs. Do not edit here.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  EFFORTS,
  MODELS,
  type Conversation,
  type ConversationSummary,
  type Effort,
  type ModelId,
  type Project,
  type PublicSettings,
} from '../shared/types.js';

/** Per-user app data folder: %APPDATA%\pm-hub on Windows, ~/Library/Application Support/pm-hub on macOS. */
export function defaultDataDir(): string {
  if (process.env.PM_HUB_DATA_DIR) return path.resolve(process.env.PM_HUB_DATA_DIR);
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'pm-hub');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'pm-hub');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'pm-hub');
}

interface SettingsFile {
  anthropicApiKey?: string;
  defaultModel: ModelId;
  defaultEffort: Effort;
  projectsDir?: string;
  theme: 'system' | 'light' | 'dark';
  /** Which GitHub account to use when Git Credential Manager holds more than one. */
  githubAccount?: string;
}

async function writeJsonAtomic(file: string, data: unknown, mode?: number): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode });
  await fsp.rename(tmp, file);
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export class Store {
  readonly dataDir: string;
  constructor(dataDir = defaultDataDir()) {
    this.dataDir = dataDir;
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  // ---------- settings ----------
  private get settingsFile() {
    return path.join(this.dataDir, 'settings.json');
  }

  readSettings(): SettingsFile {
    const s = readJson<Partial<SettingsFile>>(this.settingsFile, {});
    return {
      anthropicApiKey: s.anthropicApiKey || undefined,
      defaultModel: MODELS.some((m) => m.id === s.defaultModel) ? (s.defaultModel as ModelId) : DEFAULT_MODEL,
      defaultEffort: EFFORTS.some((e) => e.id === s.defaultEffort) ? (s.defaultEffort as Effort) : DEFAULT_EFFORT,
      projectsDir: s.projectsDir || undefined,
      theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system',
      githubAccount: typeof s.githubAccount === 'string' && s.githubAccount ? s.githubAccount : undefined,
    };
  }

  async updateSettings(patch: Partial<SettingsFile>): Promise<SettingsFile> {
    const next = { ...this.readSettings(), ...patch };
    if (patch.anthropicApiKey === '') delete next.anthropicApiKey;
    // 0600: readable only by this user (honoured on macOS/Linux; on Windows the profile folder ACL protects it).
    await writeJsonAtomic(this.settingsFile, next, 0o600);
    return next;
  }

  projectsDir(): string {
    return this.readSettings().projectsDir || path.join(this.dataDir, 'projects');
  }

  publicSettings(): PublicSettings {
    const s = this.readSettings();
    return {
      hasApiKey: Boolean(s.anthropicApiKey),
      apiKeyHint: s.anthropicApiKey ? `${s.anthropicApiKey.slice(0, 7)}…${s.anthropicApiKey.slice(-4)}` : undefined,
      defaultModel: s.defaultModel,
      defaultEffort: s.defaultEffort,
      projectsDir: this.projectsDir(),
      dataDir: this.dataDir,
      theme: s.theme,
    };
  }

  // ---------- projects ----------
  private get projectsFile() {
    return path.join(this.dataDir, 'projects.json');
  }

  listProjects(): Project[] {
    return readJson<Project[]>(this.projectsFile, []);
  }

  getProject(id: string): Project | undefined {
    return this.listProjects().find((p) => p.id === id);
  }

  async saveProject(project: Project): Promise<void> {
    const all = this.listProjects().filter((p) => p.id !== project.id);
    all.push(project);
    all.sort((a, b) => a.id.localeCompare(b.id));
    await writeJsonAtomic(this.projectsFile, all);
  }

  async removeProject(id: string): Promise<void> {
    await writeJsonAtomic(
      this.projectsFile,
      this.listProjects().filter((p) => p.id !== id),
    );
  }

  // ---------- conversations ----------
  private convDir(projectId: string) {
    return path.join(this.dataDir, 'conversations', projectId.replace(/[^A-Za-z0-9_.-]/g, '_'));
  }

  private convFile(projectId: string, id: string) {
    return path.join(this.convDir(projectId), `${id.replace(/[^A-Za-z0-9_-]/g, '')}.json`);
  }

  listConversations(projectId: string): ConversationSummary[] {
    const dir = this.convDir(projectId);
    let files: string[] = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
    const out: ConversationSummary[] = [];
    for (const f of files) {
      const c = readJson<Conversation | null>(path.join(dir, f), null);
      if (c) out.push({ id: c.id, projectId: c.projectId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt });
    }
    return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }

  getConversation(projectId: string, id: string): Conversation | undefined {
    return readJson<Conversation | undefined>(this.convFile(projectId, id), undefined);
  }

  async createConversation(projectId: string, title = 'New chat'): Promise<Conversation> {
    const now = new Date().toISOString();
    const conv: Conversation = { id: crypto.randomUUID(), projectId, title, createdAt: now, updatedAt: now, messages: [] };
    await this.saveConversation(conv);
    return conv;
  }

  async saveConversation(conv: Conversation): Promise<void> {
    await writeJsonAtomic(this.convFile(conv.projectId, conv.id), conv);
  }

  async deleteConversation(projectId: string, id: string): Promise<void> {
    await fsp.rm(this.convFile(projectId, id), { force: true });
  }

  async deleteProjectConversations(projectId: string): Promise<void> {
    await fsp.rm(this.convDir(projectId), { recursive: true, force: true });
  }
}
