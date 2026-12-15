/**
 * The connector as Claude sees it: an MCP client calls the tools. Real git, no network: a local bare
 * repo stands in for GitHub. The last block runs the built bundle (dist/server/index.mjs) over stdio,
 * the way Claude Desktop and Claude Code start it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { git } from '../../app/src/server/git.js';
import type { Project } from '../../app/src/shared/types.js';
import { createServer, defaultCommitMessage, forChat } from '../src/server.js';
import { Connector } from '../src/state.js';
import { FILING_RULES } from '../src/filingRules.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pmhub-mcp-server-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

type Text = { type: string; text?: string; data?: string; mimeType?: string };
const textOf = (r: unknown) => (((r as { content?: Text[] }).content) ?? []).map((c) => c.text ?? '').join('\n');

/** A "GitHub" repo (bare, with a README and a pm/ folder already on main) and a clone of it, registered as a PM Hub project. */
async function setUp(name: string): Promise<{ dataDir: string; clone: string; bare: string; project: Project }> {
  const bare = path.join(root, `${name}.git`);
  const seed = path.join(root, `${name}-seed`);
  const clone = path.join(root, 'data', name, 'projects', 'acme__site');
  await git(root, ['init', '--bare', '--initial-branch=main', bare]);
  await git(root, ['init', '--initial-branch=main', seed]);
  fs.mkdirSync(path.join(seed, 'pm'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'README.md'), '# site\n');
  fs.writeFileSync(path.join(seed, 'pm', 'README.md'), 'PM folder\n');
  for (const args of [['config', 'user.name', 'Seed'], ['config', 'user.email', 'seed@example.com'], ['add', '-A'], ['commit', '-m', 'seed'], ['push', pathToFileURL(bare).href, 'main']]) {
    await git(seed, args);
  }
  await git(root, ['clone', pathToFileURL(bare).href, clone]);
  await git(clone, ['config', 'user.name', 'PM Test']);
  await git(clone, ['config', 'user.email', 'pm@example.com']);
  const dataDir = path.join(root, 'data', name);
  const project: Project = { id: 'acme__site', owner: 'acme', repo: 'site', url: 'https://github.com/acme/site', path: clone, defaultBranch: 'main', pushMode: 'direct', addedAt: '' };
  const c = new Connector(dataDir);
  await c.store.saveProject(project);
  c.state.projectId = project.id;
  c.state.folders[project.id] = 'hub-test';
  await c.save();
  return { dataDir, clone, bare, project };
}

async function connectClient(dataDir: string): Promise<Client> {
  const server = createServer({ connector: new Connector(dataDir), addedBy: async () => 'PM Test' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(b);
  return client;
}

describe('the tools Claude sees', () => {
  it('lists six plain tools and sends the filing rules as instructions', async () => {
    const client = await connectClient(path.join(root, 'data', 'empty'));
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(['pm_connect', 'pm_file', 'pm_list', 'pm_push', 'pm_read', 'pm_status']);
    expect(client.getInstructions()).toContain(FILING_RULES);
    const prompt = await client.getPrompt({ name: 'pm-hub-rules' });
    expect(JSON.stringify(prompt.messages)).toContain('## Summary format');
    const res = await client.readResource({ uri: 'pm-hub://filing-rules' });
    expect(JSON.stringify(res.contents)).toContain('Only write inside pm/');
  });

  it('asks for the repo link before anything else, and refuses links that are not GitHub repos', async () => {
    const client = await connectClient(path.join(root, 'data', 'empty2'));
    const r = await client.callTool({ name: 'pm_file', arguments: { kind: 'note', title: 'x', text: 'y', summary: 'z' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('call pm_connect');
    const c = await client.callTool({ name: 'pm_connect', arguments: { repo_url: 'https://gitlab.com/acme/site' } });
    expect(c.isError).toBe(true);
    expect(textOf(c)).toContain("isn't a GitHub repo link");
  });
});

describe('file, status, push (local "GitHub")', { timeout: 180_000 }, () => {
  let env: Awaited<ReturnType<typeof setUp>>;
  let client: Client;
  beforeAll(async () => {
    env = await setUp('flow');
    client = await connectClient(env.dataDir);
  });

  it('files a note, a file and a link into pm/hub-test, shows them as waiting, pushes pm/ only', async () => {
    const note = await client.callTool({
      name: 'pm_file',
      arguments: { kind: 'note', title: 'Kickoff call', folder: 'meetings', date: '2026-12-09', text: 'footer black, Jane designs Fri', summary: '# Kickoff call\n\n## Decisions\n- Footer is black\n\n## Action items\n- [ ] Jane: designs (Friday)' },
    });
    expect(note.isError).toBeFalsy();
    expect(textOf(note)).toContain('pm/hub-test/meetings/2026-12-09-kickoff-call.md');

    const src = path.join(root, 'status-report.txt');
    fs.writeFileSync(src, 'Week 50: on track. Risk: content late.');
    const first = await client.callTool({ name: 'pm_file', arguments: { kind: 'file', title: 'Status report week 50', folder: 'status-reports', date: '2026-12-11', source_path: src } });
    expect(textOf(first)).toContain('Nothing saved yet');
    expect(textOf(first)).toContain('Risk: content late.');
    const file = await client.callTool({
      name: 'pm_file',
      arguments: { kind: 'file', title: 'Status report week 50', folder: 'status-reports', date: '2026-12-11', source_path: src, summary: '## Key points\n- On track\n- Risk: content late', index_line: 'Week 50: on track, content late' },
    });
    expect(textOf(file)).toContain('pm/hub-test/status-reports/2026-12-11-status-report-week-50.txt');
    expect(textOf(file)).toContain('pm/hub-test/status-reports/2026-12-11-status-report-week-50.md');

    const link = await client.callTool({ name: 'pm_file', arguments: { kind: 'link', title: 'Figma', url: 'https://figma.com/file/abc', text: 'Homepage designs', date: '2026-12-11' } });
    expect(textOf(link)).toContain('pm/hub-test/links/2026-12-11-figma.md');

    // something outside pm/ that must never be pushed
    fs.writeFileSync(path.join(env.clone, 'README.md'), '# changed outside pm\n');

    const status = textOf(await client.callTool({ name: 'pm_status', arguments: {} }));
    expect(status).toContain('Connected to acme/site');
    expect(status).toContain('Working inside pm/hub-test/');
    expect(status).toContain('- new: pm/hub-test/INDEX.md');
    expect(status).toContain('- new: pm/hub-test/links/2026-12-11-figma.md');
    expect(status).toContain('outside pm/ in this folder are ignored');

    const list = textOf(await client.callTool({ name: 'pm_list', arguments: { query: 'content late' } }));
    expect(list).toContain('pm/hub-test/status-reports/2026-12-11-status-report-week-50.md');
    const read = textOf(await client.callTool({ name: 'pm_read', arguments: { path: 'pm/hub-test/INDEX.md' } }));
    expect(read).toContain('[Kickoff call](meetings/2026-12-09-kickoff-call.md)');
    const outside = await client.callTool({ name: 'pm_read', arguments: { path: '../../../../etc/hosts' } });
    expect(outside.isError).toBe(true);

    const push = await client.callTool({ name: 'pm_push', arguments: {} });
    expect(push.isError).toBeFalsy();
    expect(textOf(push)).toContain('Pushed to GitHub (main)');

    const files = (await git(env.bare, ['ls-tree', '-r', '--name-only', 'main'])).stdout.trim().split('\n').sort();
    expect(files).toEqual([
      'README.md',
      'pm/README.md',
      'pm/hub-test/INDEX.md',
      'pm/hub-test/links/2026-12-11-figma.md',
      'pm/hub-test/meetings/2026-12-09-kickoff-call.md',
      'pm/hub-test/status-reports/2026-12-11-status-report-week-50.md',
      'pm/hub-test/status-reports/2026-12-11-status-report-week-50.txt',
    ]);
    expect((await git(env.bare, ['show', 'main:README.md'])).stdout).toBe('# site\n');
    const subject = (await git(env.bare, ['log', '-1', '--format=%s', 'main'])).stdout.trim();
    expect(subject).toBe('PM Hub: file 3 references in pm/hub-test (figma, kickoff call, status report week 50)');

    const after = textOf(await client.callTool({ name: 'pm_status', arguments: {} }));
    expect(after).toContain('Nothing is waiting');
  });
});

describe('messages', () => {
  it('commit message names what was filed, not INDEX.md or summaries', () => {
    expect(defaultCommitMessage(['added: pm/x/INDEX.md', 'added: pm/x/sows/2026-12-01-sow.pdf', 'added: pm/x/sows/2026-12-01-sow.md'], 'x')).toBe('PM Hub: file 1 reference in pm/x (sow)');
    expect(defaultCommitMessage(['modified: pm/INDEX.md'], '')).toBe('PM Hub: update pm');
  });
  it('app button names become chat instructions', () => {
    expect(forChat("GitHub didn't accept the push. Make sure you're signed in (Settings → GitHub) with an account")).not.toContain('Settings');
    expect(forChat('Click “Push to GitHub” again: PM Hub will bring in their changes first.')).toContain('Ask Claude to push again');
  });
});

/** A one-page PDF whose text is "Footer stays black". */
function tinyPdf(): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = 'BT /F1 12 Tf 20 50 Td (Footer stays black) Tj ET';
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

describe('the built bundle over stdio (as Claude starts it)', { timeout: 180_000 }, () => {
  const bundle = path.resolve(import.meta.dirname, '..', 'dist', 'server', 'index.mjs');
  it.skipIf(!fs.existsSync(bundle))('starts, lists the tools, reads a PDF and files it', async () => {
    const env = await setUp('stdio');
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle],
      env: { ...(process.env as Record<string, string>), PM_HUB_DATA_DIR: env.dataDir },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(transport);
    try {
      expect((await client.listTools()).tools).toHaveLength(6);
      const pdf = path.join(root, 'Decision log.pdf');
      fs.writeFileSync(pdf, tinyPdf());
      const first = await client.callTool({ name: 'pm_file', arguments: { kind: 'file', title: 'Decision log', folder: 'decisions', source_path: pdf } });
      expect(textOf(first)).toContain('Footer stays black');
      const r = await client.callTool({ name: 'pm_file', arguments: { kind: 'file', title: 'Decision log', folder: 'decisions', date: '2026-12-12', source_path: pdf, summary: '## Decisions\n- Footer stays black' } });
      expect(textOf(r)).toContain('pm/hub-test/decisions/2026-12-12-decision-log.pdf');
      expect(fs.readFileSync(path.join(env.clone, 'pm', 'hub-test', 'decisions', '2026-12-12-decision-log.pdf'))).toEqual(fs.readFileSync(pdf));
      const read = textOf(await client.callTool({ name: 'pm_read', arguments: { path: 'pm/hub-test/decisions/2026-12-12-decision-log.pdf' } }));
      expect(read).toContain('Footer stays black');
    } finally {
      await client.close();
    }
  });
});
