import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { Store } from './store.js';
import {
  cloneRepo,
  detectDefaultBranch,
  initialPushMode,
  repairProjectBranch,
  remoteIsEmpty,
  describeChangesForCommit,
  discardFile,
  gitUserName,
  INBOX_DIR,
  prepareClone,
  previewFile,
  projectId,
  pullLatest,
  pushToGitHub,
  syncStatus,
  fetchRemote,
} from './git.js';
import { cancelClaudeLogin, claudeLoginState, onClaudeSignedIn, sendClaudeLoginCode, startClaudeLogin } from './claudeLogin.js';
import { branchProtected, cancelDeviceLogin, configureGitHub, deviceLoginState, ghInstalled, githubAuthStatus, startDeviceLogin } from './github.js';
import { claudeAuthStatus, COMMIT_SYSTEM, fallbackCommitMessage, oneShot, runAgent, stopRun, withSignature, type RunHandle } from './agent.js';
import { parseGitHubRepo } from './pmPaths.js';
import {
  EFFORTS,
  MODELS,
  type Attachment,
  type ChatBlock,
  type ChatMessage,
  type ClaudeAuthStatus,
  type Conversation,
  type Effort,
  type Project,
  type StreamEvent,
} from '../shared/types.js';

export interface ServerOptions {
  store: Store;
  webDir?: string;
  port: number;
}

function titleFrom(text: string, attachments: Attachment[]): string {
  const firstLine = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  const clean = firstLine.replace(/https?:\/\/\S+/g, (u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return u;
    }
  });
  if (clean) return clean.length > 52 ? `${clean.slice(0, 50).replace(/\s+\S*$/, '')}…` : clean;
  if (attachments.length) return attachments.length === 1 ? attachments[0].name : `${attachments.length} files`;
  return 'New chat';
}

/** PM Hub's version, from app/package.json (dist/server/ and src/server/ are both two levels down). */
export const PM_HUB_VERSION: string = (() => {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return (JSON.parse(fs.readFileSync(path.resolve(here, '..', '..', 'package.json'), 'utf8')) as { version?: string }).version ?? 'dev';
  } catch {
    return 'dev';
  }
})();

function safeFileName(name: string): string {
  const base = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim();
  return base.slice(-120) || 'file';
}

export function createServer({ store, webDir, port }: ServerOptions) {
  const app = express();
  app.disable('x-powered-by');
  configureGitHub({ preferredAccount: () => store.readSettings().githubAccount });

  // Only this computer may talk to the server, and only from PM Hub's own page (blocks DNS rebinding / CSRF).
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const host = req.headers.host ?? '';
    if (!allowedHosts.has(host) && !(process.env.PM_HUB_DEV && /^(127\.0\.0\.1|localhost):\d+$/.test(host))) {
      res.status(403).send('Forbidden');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, '')) && !process.env.PM_HUB_DEV) {
        res.status(403).json({ error: 'Cross-origin request refused.' });
        return;
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  // Lets a launcher tell that PM Hub (and not something else) is already running on this port.
  app.get('/api/health', (_req, res) => {
    res.json({ app: 'pm-hub', version: PM_HUB_VERSION });
  });

  const upload = multer({
    storage: multer.diskStorage({ destination: path.join(store.dataDir, 'uploads-tmp') }),
    limits: { fileSize: 200 * 1024 * 1024, files: 30 },
  });
  fs.mkdirSync(path.join(store.dataDir, 'uploads-tmp'), { recursive: true });

  const runs = new Map<string, RunHandle>();
  const sse = new Set<Response>();
  let claudeCache: { at: number; status: ClaudeAuthStatus } | undefined;
  // Check the Claude sign-in once at startup, so the chat knows straight away whether to show "Sign in to Claude".
  void claudeAuthStatus(store.readSettings().anthropicApiKey)
    .then((status) => (claudeCache ??= { at: Date.now(), status }))
    .catch(() => undefined);
  onClaudeSignedIn(() => (claudeCache = undefined));

  const broadcast = (event: object) => {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const r of sse) r.write(line);
  };

  // Projects saved by older versions may have "HEAD" as their branch (empty repos): fix them
  // once at startup. API calls wait for this; it's instant when nothing needs fixing.
  const repaired = (async () => {
    for (const p of store.listProjects()) {
      try {
        const fixed = await repairProjectBranch(p);
        if (fixed) await store.saveProject(fixed);
      } catch (err) {
        console.error(`Couldn't re-detect the branch of ${p.id}:`, err);
      }
    }
  })();
  app.use('/api', (req, _res, next) => {
    if (req.path === '/events') return next();
    repaired.then(() => next(), () => next());
  });

  const getProject = (req: Request, res: Response): Project | undefined => {
    const p = store.getProject(String(req.params.id));
    if (!p) res.status(404).json({ error: 'Project not found.' });
    return p;
  };
  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response) => {
      fn(req, res).catch((err: Error) => {
        console.error(err);
        if (!res.headersSent) res.status(500).json({ error: err.message });
        else res.end();
      });
    };

  // ---------- live events (sync indicator refresh) ----------
  app.get('/api/events', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    sse.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      sse.delete(res);
    });
  });

  // ---------- settings & auth ----------
  app.get(
    '/api/state',
    wrap(async (_req, res) => {
      res.json({ settings: store.publicSettings(), projects: store.listProjects(), gitUser: await gitUserName() });
    }),
  );

  app.put(
    '/api/settings',
    wrap(async (req, res) => {
      const b = req.body ?? {};
      const patch: Parameters<Store['updateSettings']>[0] = {};
      if (typeof b.apiKey === 'string') {
        const key = b.apiKey.trim();
        if (key && !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) {
          res.status(400).json({ error: 'That does not look like an Anthropic API key (it starts with sk-ant-).' });
          return;
        }
        patch.anthropicApiKey = key;
        claudeCache = undefined;
      }
      if (MODELS.some((m) => m.id === b.defaultModel)) patch.defaultModel = b.defaultModel;
      if (EFFORTS.some((e) => e.id === b.defaultEffort)) patch.defaultEffort = b.defaultEffort;
      if (b.theme === 'system' || b.theme === 'light' || b.theme === 'dark') patch.theme = b.theme;
      if (typeof b.projectsDir === 'string') {
        const dir = b.projectsDir.trim();
        if (dir && !path.isAbsolute(dir)) {
          res.status(400).json({ error: 'Use a full folder path, for example C:\\Users\\you\\PM Hub projects.' });
          return;
        }
        patch.projectsDir = dir || undefined;
      }
      await store.updateSettings(patch);
      res.json(store.publicSettings());
    }),
  );

  app.get(
    '/api/claude/status',
    wrap(async (req, res) => {
      const deep = req.query.deep === '1';
      if (!deep && claudeCache && Date.now() - claudeCache.at < 5 * 60_000) {
        res.json(claudeCache.status);
        return;
      }
      const status = await claudeAuthStatus(store.readSettings().anthropicApiKey, deep);
      claudeCache = { at: Date.now(), status };
      res.json(status);
    }),
  );
  // "Sign in to Claude" inside PM Hub (runs `claude auth login` with the SDK's bundled Claude Code).
  app.post('/api/claude/login', (_req, res) => res.json(startClaudeLogin()));
  app.get('/api/claude/login', (_req, res) => res.json(claudeLoginState()));
  app.post('/api/claude/login/code', (req, res) => {
    const ok = sendClaudeLoginCode(String(req.body?.code ?? ''));
    if (!ok) res.status(400).json({ error: "That doesn't look like the code from claude.ai. Copy it again and paste it here." });
    else res.json(claudeLoginState());
  });
  app.delete('/api/claude/login', (_req, res) => {
    cancelClaudeLogin();
    res.json({ ok: true });
  });

  app.get('/api/github/status', wrap(async (req, res) => res.json(await githubAuthStatus(req.query.refresh === '1'))));
  app.post('/api/github/login', wrap(async (_req, res) => res.json(await startDeviceLogin())));
  app.get('/api/github/login', (_req, res) => res.json(deviceLoginState()));
  app.delete('/api/github/login', (_req, res) => {
    cancelDeviceLogin();
    res.json({ ok: true });
  });
  // Pick which GitHub account to use when Git Credential Manager holds several.
  app.put(
    '/api/github/account',
    wrap(async (req, res) => {
      const account = typeof req.body?.account === 'string' ? req.body.account.trim() : '';
      const known = (await githubAuthStatus(true)).accounts ?? [];
      if (!known.includes(account)) {
        res.status(400).json({ error: 'That GitHub account is not signed in on this computer.' });
        return;
      }
      await store.updateSettings({ githubAccount: account });
      res.json(await githubAuthStatus(true));
    }),
  );

  // ---------- projects ----------
  app.post(
    '/api/projects',
    wrap(async (req, res) => {
      const parsed = parseGitHubRepo(String(req.body?.url ?? ''));
      if (!parsed) {
        res.status(400).json({ error: 'Paste a GitHub repo link, like https://github.com/owner/repo.' });
        return;
      }
      const id = projectId(parsed.owner, parsed.repo);
      const existing = store.getProject(id);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache' });
      const send = (o: object) => res.write(`${JSON.stringify(o)}\n`);
      if (existing && fs.existsSync(path.join(existing.path, '.git'))) {
        const fixed = await repairProjectBranch(existing);
        if (fixed) await store.saveProject(fixed);
        send({ type: 'done', project: fixed ?? existing, message: 'This project is already in PM Hub.' });
        res.end();
        return;
      }
      const auth = await githubAuthStatus(true);
      if (!auth.ok) {
        send({ type: 'error', kind: 'auth', message: 'Sign in to GitHub first, then add the project again.' });
        res.end();
        return;
      }
      const url = `https://github.com/${parsed.owner}/${parsed.repo}`;
      const dest = path.join(store.projectsDir(), id);
      if (fs.existsSync(dest) && !fs.existsSync(path.join(dest, '.git'))) await fsp.rm(dest, { recursive: true, force: true });
      if (!fs.existsSync(dest)) {
        send({ type: 'progress', message: `Downloading ${parsed.owner}/${parsed.repo}${req.body?.full === true ? '' : ' (pm/ and top-level files)'}…` });
        const r = await cloneRepo(`${url}.git`, dest, { full: req.body?.full === true, onProgress: (line) => send({ type: 'progress', message: line }) });
        if (!r.ok) {
          send({ type: 'error', kind: r.error.kind, message: r.error.message, detail: r.raw.slice(-1500) });
          res.end();
          return;
        }
      }
      await prepareClone(dest);
      send({ type: 'progress', message: 'Checking the default branch…' });
      const branch = await detectDefaultBranch(dest);
      const protectedBranch = branch.empty ? undefined : await branchProtected(parsed.owner, parsed.repo, branch.branch);
      const project: Project = {
        id,
        owner: parsed.owner,
        repo: parsed.repo,
        url,
        path: dest,
        defaultBranch: branch.branch,
        pushMode: initialPushMode({ empty: branch.empty, protectedBranch, previous: existing?.pushMode }),
        addedAt: new Date().toISOString(),
      };
      await store.saveProject(project);
      send({ type: 'done', project });
      res.end();
    }),
  );

  app.patch(
    '/api/projects/:id',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      if (req.body?.pushMode === 'pull-request' && (await remoteIsEmpty(p.path))) {
        res.status(400).json({
          error: `A pull request needs a ${p.defaultBranch} branch on GitHub to merge into, and this repo is still empty. Push once to create it, then switch to pull requests.`,
        });
        return;
      }
      if (req.body?.pushMode === 'pull-request' && p.pushMode !== 'pull-request' && !(await ghInstalled())) {
        res.status(400).json({ error: 'Opening pull requests needs the GitHub CLI. Install it from https://cli.github.com, then try again.' });
        return;
      }
      if (req.body?.pushMode === 'direct' || req.body?.pushMode === 'pull-request') p.pushMode = req.body.pushMode;
      await store.saveProject(p);
      res.json(p);
    }),
  );

  app.delete(
    '/api/projects/:id',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      await store.removeProject(p.id);
      await store.deleteProjectConversations(p.id);
      // Only ever delete clones inside PM Hub's own projects folder.
      const inside = path.relative(store.projectsDir(), p.path);
      if (req.query.deleteFiles === '1' && inside && !inside.startsWith('..') && !path.isAbsolute(inside)) {
        await fsp.rm(p.path, { recursive: true, force: true });
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/projects/:id/open-folder',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      const target = path.join(p.path, 'pm');
      await fsp.mkdir(target, { recursive: true });
      const { default: open } = await import('open');
      await open(target);
      res.json({ ok: true });
    }),
  );

  // ---------- conversations ----------
  app.get('/api/projects/:id/conversations', (req, res) => {
    const p = getProject(req, res);
    if (p) res.json(store.listConversations(p.id));
  });

  app.post(
    '/api/projects/:id/conversations',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (p) res.json(await store.createConversation(p.id));
    }),
  );

  app.get('/api/projects/:id/conversations/:cid', (req, res) => {
    const c = store.getConversation(String(req.params.id), String(req.params.cid));
    if (!c) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ ...c, running: runs.has(c.id) });
  });

  app.patch(
    '/api/projects/:id/conversations/:cid',
    wrap(async (req, res) => {
      const c = store.getConversation(String(req.params.id), String(req.params.cid));
      if (!c) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      const title = String(req.body?.title ?? '').trim().slice(0, 120);
      if (title) c.title = title;
      c.updatedAt = new Date().toISOString();
      await store.saveConversation(c);
      res.json(c);
    }),
  );

  app.delete(
    '/api/projects/:id/conversations/:cid',
    wrap(async (req, res) => {
      const cid = String(req.params.cid);
      const run = runs.get(cid);
      if (run) await stopRun(run);
      await store.deleteConversation(String(req.params.id), cid);
      res.json({ ok: true });
    }),
  );

  // ---------- uploads (staged in the clone's git-ignored .pm-hub/inbox) ----------
  app.post(
    '/api/projects/:id/uploads',
    upload.array('files', 30),
    wrap(async (req, res) => {
      const p = getProject(req, res);
      const files = (req.files as Express.Multer.File[]) ?? [];
      if (!p) {
        for (const f of files) await fsp.rm(f.path, { force: true });
        return;
      }
      const out: Attachment[] = [];
      for (const f of files) {
        const id = crypto.randomUUID().slice(0, 8);
        const name = safeFileName(Buffer.from(f.originalname, 'latin1').toString('utf8'));
        const rel = `${INBOX_DIR}/inbox/${id}/${name}`;
        const abs = path.join(p.path, ...rel.split('/'));
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        await fsp.copyFile(f.path, abs);
        await fsp.rm(f.path, { force: true });
        out.push({ id, name, size: f.size, mime: f.mimetype || 'application/octet-stream', stagedPath: rel });
      }
      res.json(out);
    }),
  );

  // ---------- chat ----------
  app.post(
    '/api/projects/:id/conversations/:cid/messages',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      const conv = store.getConversation(p.id, String(req.params.cid));
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      if (runs.has(conv.id)) {
        res.status(409).json({ error: 'Claude is still answering in this chat. Stop it or wait.' });
        return;
      }
      const settings = store.readSettings();
      const text = String(req.body?.text ?? '');
      const attachments: Attachment[] = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
      for (const a of attachments) {
        if (!/^[a-f0-9-]{8}$/.test(a.id) || !a.stagedPath?.startsWith(`${INBOX_DIR}/inbox/${a.id}/`) || a.stagedPath.includes('..')) {
          res.status(400).json({ error: 'Bad attachment.' });
          return;
        }
      }
      const model = MODELS.some((m) => m.id === req.body?.model) ? String(req.body.model) : settings.defaultModel;
      const effort: Effort = EFFORTS.some((e) => e.id === req.body?.effort) ? req.body.effort : settings.defaultEffort;
      if (!text.trim() && !attachments.length) {
        res.status(400).json({ error: 'Type a message or attach a file.' });
        return;
      }

      const now = () => new Date().toISOString();
      const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', createdAt: now(), text, attachments };
      const reply: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', createdAt: now(), blocks: [], model, effort };
      conv.messages.push(userMsg, reply);
      const firstMessage = conv.messages.filter((m) => m.role === 'user').length === 1;
      if (firstMessage && (conv.title === 'New chat' || !conv.title)) conv.title = titleFrom(text, attachments);
      conv.updatedAt = now();
      await store.saveConversation(conv);

      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
      let clientGone = false;
      res.on('close', () => (clientGone = true));
      const send = (e: StreamEvent) => {
        if (!clientGone) res.write(`${JSON.stringify(e)}\n`);
      };
      send({ type: 'start', messageId: reply.id });
      if (firstMessage) send({ type: 'title', title: conv.title });

      let saveTimer: NodeJS.Timeout | undefined;
      const scheduleSave = () => {
        if (saveTimer) return;
        saveTimer = setTimeout(() => {
          saveTimer = undefined;
          conv.updatedAt = now();
          store.saveConversation(conv).catch(() => {});
        }, 1500);
      };
      const blocks = reply.blocks as ChatBlock[];
      const onEvent = (e: StreamEvent) => {
        if (e.type === 'text') {
          const last = blocks[blocks.length - 1];
          if (last?.type === 'text') last.text += e.text;
          else blocks.push({ type: 'text', text: e.text });
        } else if (e.type === 'tool_start') {
          blocks.push({ type: 'tool', id: e.id, name: e.name, label: e.label, input: e.input, done: false });
        } else if (e.type === 'tool_end') {
          const b = blocks.find((x) => x.type === 'tool' && x.id === e.id);
          if (b && b.type === 'tool') Object.assign(b, { label: e.label, result: e.result, isError: e.isError, done: true });
        } else if (e.type === 'error') {
          reply.error = e.message;
        } else if (e.type === 'done') {
          reply.stopped = e.stopped;
        }
        send(e);
        scheduleSave();
      };

      const pmName = await gitUserName(p.path);
      const allAttachments = conv.messages.flatMap((m) => m.attachments ?? []);
      try {
        await runAgent({
          project: p,
          pmName,
          text,
          attachments,
          allAttachments,
          model,
          effort,
          resumeSessionId: conv.sessionId,
          apiKey: settings.anthropicApiKey,
          onEvent,
          onSessionId: (id) => {
            conv.sessionId = id;
            scheduleSave();
          },
          onWrite: () => broadcast({ type: 'pm-changed', projectId: p.id }),
          onHandle: (h) => runs.set(conv.id, h),
        });
      } finally {
        runs.delete(conv.id);
        if (saveTimer) clearTimeout(saveTimer);
        for (const b of blocks) if (b.type === 'tool' && !b.done) b.done = true;
        conv.updatedAt = now();
        await store.saveConversation(conv);
        broadcast({ type: 'pm-changed', projectId: p.id });
        res.end();
      }
    }),
  );

  app.post(
    '/api/projects/:id/conversations/:cid/stop',
    wrap(async (req, res) => {
      const run = runs.get(String(req.params.cid));
      if (run) await stopRun(run);
      res.json({ ok: true, wasRunning: Boolean(run) });
    }),
  );

  // ---------- sync ----------
  app.get(
    '/api/projects/:id/sync',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (p) res.json(await syncStatus(p, { fetch: req.query.fetch === '1', forceFetch: req.query.force === '1' }));
    }),
  );

  app.get(
    '/api/projects/:id/file',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      try {
        res.json(await previewFile(p, String(req.query.path ?? ''), { preferText: req.query.view === '1' }));
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }),
  );

  app.post(
    '/api/projects/:id/sync/draft-message',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      const who = await gitUserName(p.path);
      const { files, excerpt } = await describeChangesForCommit(p);
      if (!files.length) {
        res.json({ message: withSignature('Update PM references', who), drafted: false });
        return;
      }
      try {
        const text = await oneShot(
          `Write the commit message for these changes in the pm/ folder.\n\nFiles:\n${files.join('\n')}\n\nExcerpts:${excerpt || ' (none)'}`,
          { system: COMMIT_SYSTEM, apiKey: store.readSettings().anthropicApiKey, timeoutMs: 45_000 },
        );
        res.json({ message: withSignature(text.replace(/^```\w*\n?|```$/g, '').trim(), who), drafted: true });
      } catch {
        res.json({ message: withSignature(fallbackCommitMessage(files), who), drafted: false });
      }
    }),
  );

  app.post(
    '/api/projects/:id/sync/push',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      const who = await gitUserName(p.path);
      const message = String(req.body?.message ?? '').trim();
      const r = await pushToGitHub(p, message ? withSignature(message, who) : '', { keepMine: Boolean(req.body?.keepMine) });
      broadcast({ type: 'pm-changed', projectId: p.id });
      res.json(r);
    }),
  );

  app.post(
    '/api/projects/:id/sync/pull',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      const r = await pullLatest(p);
      broadcast({ type: 'pm-changed', projectId: p.id });
      res.json(r);
    }),
  );

  app.post(
    '/api/projects/:id/sync/discard',
    wrap(async (req, res) => {
      const p = getProject(req, res);
      if (!p) return;
      try {
        const r = await discardFile(p, String(req.body?.path ?? ''));
        broadcast({ type: 'pm-changed', projectId: p.id });
        res.json(r);
      } catch (err) {
        res.status(400).json({ ok: false, message: (err as Error).message });
      }
    }),
  );

  // Background fetch so "N new on GitHub" stays fresh.
  const poll = setInterval(() => {
    for (const p of store.listProjects()) {
      if (!fs.existsSync(p.path)) continue;
      fetchRemote(p)
        .then(() => broadcast({ type: 'pm-changed', projectId: p.id }))
        .catch(() => {});
    }
  }, 120_000);
  poll.unref();

  // ---------- the UI ----------
  if (webDir && fs.existsSync(webDir)) {
    app.use(express.static(webDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html')));
  }

  return app;
}
