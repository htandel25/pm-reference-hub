/**
 * The connector as Claude sees it: an MCP client calls the tools. Real git, no network: a local bare
 * repo stands in for GitHub. The last block runs the built bundle over stdio, as Claude Desktop and
 * Claude Code start it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, describe, expect, it } from 'vitest';
import { git } from '../src/core/server/git.js';
import type { Project } from '../src/core/shared/types.js';
import { createServer, defaultCommitMessage, forChat } from '../src/server.js';
import { Connector } from '../src/state.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-server-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

type Text = { type: string; text?: string };
const textOf = (r: unknown) => ((r as { content?: Text[] }).content ?? []).map((c) => c.text ?? '').join('\n');

async function setUp(name: string, role?: 'pm' | 'qa'): Promise<{ dataDir: string; clone: string; bare: string }> {
  const bare = path.join(tmp, `${name}.git`);
  const seed = path.join(tmp, `${name}-seed`);
  const clone = path.join(tmp, 'data', name, 'projects', 'acme__site');
  await git(tmp, ['init', '--bare', '--initial-branch=main', bare]);
  await git(tmp, ['init', '--initial-branch=main', seed]);
  fs.mkdirSync(path.join(seed, 'project-context', 'glossary'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'README.md'), '# site\n');
  fs.writeFileSync(path.join(seed, 'project-context', 'glossary', '2026-11-01-sxa.md'), '# SXA\n\n## Meaning\nSitecore Experience Accelerator, the toolkit the site is built with.\n');
  for (const args of [['config', 'user.name', 'Seed'], ['config', 'user.email', 'seed@example.com'], ['add', '-A'], ['commit', '-m', 'seed'], ['push', pathToFileURL(bare).href, 'main']]) {
    await git(seed, args);
  }
  await git(tmp, ['clone', pathToFileURL(bare).href, clone]);
  await git(clone, ['config', 'user.name', 'PM Test']);
  await git(clone, ['config', 'user.email', 'pm@example.com']);
  const dataDir = path.join(tmp, 'data', name);
  const project: Project = { id: 'acme__site', owner: 'acme', repo: 'site', url: 'https://github.com/acme/site', path: clone, defaultBranch: 'main', pushMode: 'direct', addedAt: '' };
  const c = new Connector(dataDir);
  await c.store.saveProject(project);
  c.state.projectId = project.id;
  if (role) c.state.roles[project.id] = role;
  await c.save();
  return { dataDir, clone, bare };
}

async function client(dataDir: string): Promise<Client> {
  const server = createServer({ connector: new Connector(dataDir), addedBy: async () => 'PM Test' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const cl = new Client({ name: 'test', version: '1.0.0' });
  await cl.connect(b);
  return cl;
}

const decision = {
  folder: 'decisions',
  title: 'Footer layout',
  date: '2026-12-04',
  content: '# Footer layout\n\n## Decision\nThe footer uses three columns on desktop and one on mobile, newsletter form last.\n\n## Why\nThe client wants the newsletter less prominent; this matches the approved Figma design from the 4 December review.',
};

describe('the tools, as Claude calls them', () => {
  it('lists nine tools, five prompts, the rules and templates', async () => {
    const { dataDir } = await setUp('list');
    const cl = await client(dataDir);
    expect((await cl.listTools()).tools.map((t) => t.name).sort()).toEqual(['pc_add', 'pc_check', 'pc_connect', 'pc_discard', 'pc_push', 'pc_read', 'pc_recent', 'pc_search', 'pc_status']);
    expect((await cl.listPrompts()).prompts.map((p) => p.name).sort()).toEqual(['pc-ask', 'pc-fsd', 'pc-plan', 'pc-rules', 'pc-tracker']);
    const fsd = await cl.getPrompt({ name: 'pc-fsd', arguments: { feature: 'Hero banner' } });
    expect(textOf({ content: [fsd.messages[0].content] })).toContain('FSD) for: Hero banner');
    expect(cl.getInstructions()).toContain('## Quality filter');
    const templates = await cl.readResource({ uri: 'project-context://templates' });
    expect(JSON.stringify(templates)).toContain('## Steps to reproduce');
  });

  it('without a role nothing is added; a wrong role is told which folders it has', async () => {
    const { dataDir } = await setUp('roles');
    const cl = await client(dataDir);
    const none = await cl.callTool({ name: 'pc_add', arguments: decision });
    expect(none.isError).toBe(true);
    expect(textOf(none)).toMatch(/No role/);
    const status = await cl.callTool({ name: 'pc_status', arguments: {} });
    expect(textOf(status)).toContain('No role yet');
    const { dataDir: qaDir } = await setUp('roles-qa', 'qa');
    const qa = await client(qaDir);
    expect(textOf(await qa.callTool({ name: 'pc_add', arguments: decision }))).toContain('you can add to qa-findings, mistakes, how-to, not decisions/');
  });

  it('add, refuse, check, search, read, status, recent and push: only the context folder reaches GitHub', async () => {
    const { dataDir, clone, bare } = await setUp('flow', 'pm');
    const cl = await client(dataDir);
    fs.writeFileSync(path.join(clone, 'README.md'), '# changed outside the context\n');

    const added = await cl.callTool({ name: 'pc_add', arguments: decision });
    expect(added.isError).toBeFalsy();
    expect(textOf(added)).toContain('project-context/decisions/2026-12-04-footer-layout.md');

    const thin = await cl.callTool({ name: 'pc_add', arguments: { folder: 'glossary', title: 'CDN', content: '# CDN\n\n## Meaning\nTBD' } });
    expect(thin.isError).toBe(true);
    expect(textOf(thin)).toMatch(/Nothing was added[\s\S]*Not worth keeping yet[\s\S]*Incomplete/);

    const check = await cl.callTool({ name: 'pc_check', arguments: decision });
    expect(textOf(check)).toContain('Duplicate');

    expect(textOf(await cl.callTool({ name: 'pc_search', arguments: { query: 'newsletter' } }))).toContain('decisions/2026-12-04-footer-layout.md');
    expect(textOf(await cl.callTool({ name: 'pc_search', arguments: {} }))).toContain('INDEX.md:');
    expect(textOf(await cl.callTool({ name: 'pc_read', arguments: { path: 'project-context/glossary/2026-11-01-sxa.md' } }))).toContain('Sitecore Experience Accelerator');
    expect((await cl.callTool({ name: 'pc_read', arguments: { path: '../../x' } })).isError).toBe(true);

    const status = textOf(await cl.callTool({ name: 'pc_status', arguments: {} }));
    expect(status).toContain('Role: pm (Project manager)');
    expect(status).toContain('new: project-context/decisions/2026-12-04-footer-layout.md');
    expect(status).toContain('outside project-context/ in this folder are ignored');

    const push = await cl.callTool({ name: 'pc_push', arguments: {} });
    expect(push.isError, textOf(push)).toBeFalsy();
    expect(textOf(push)).toContain('Pushed to GitHub (main)');
    const files = (await git(bare, ['show', '--name-only', '--format=%s', 'main'])).stdout;
    expect(files).toContain('Project context: add 1 entry (decisions: footer layout)');
    expect(files).toContain('project-context/decisions/2026-12-04-footer-layout.md');
    expect(files).toContain('project-context/INDEX.md');
    expect(files).not.toContain('README.md');

    const recent = textOf(await cl.callTool({ name: 'pc_recent', arguments: { days: 30 } }));
    expect(recent).toContain('added project-context/decisions/2026-12-04-footer-layout.md');
    expect(recent).toContain('added project-context/glossary/2026-11-01-sxa.md');
  });
});

describe('taking back an entry before it is pushed', () => {
  it('removes the entry, its original and INDEX row, and restores the entry it replaced', async () => {
    const { dataDir, clone } = await setUp('discard', 'pm');
    const cl = await client(dataDir);
    const sxa = 'project-context/glossary/2026-11-01-sxa.md';
    const doc = path.join(tmp, 'sxa-notes.txt');
    fs.writeFileSync(doc, 'SXA here means the headless SXA starter, not classic SXA.');
    const content = '# SXA\n\n## Meaning\nOn this project SXA means the headless SXA starter kit used with Next.js, not the classic MVC SXA. Pages are built from its components.';
    const refused = await cl.callTool({ name: 'pc_add', arguments: { folder: 'glossary', title: 'SXA', content, source_path: doc } });
    expect(textOf(refused)).toContain('Duplicate');
    const added = await cl.callTool({ name: 'pc_add', arguments: { folder: 'glossary', title: 'SXA', content, source_path: doc, supersedes: sxa, go_ahead: 'Yes, replace it, it is headless now' } });
    expect(textOf(added), textOf(added)).toContain(`Marked ${sxa} as replaced`);
    const today = /glossary\/(\d{4}-\d{2}-\d{2})-sxa\.md/.exec(textOf(added))![1];
    expect(fs.readFileSync(path.join(clone, sxa), 'utf8')).toContain('**Replaced**');

    const notNew = await cl.callTool({ name: 'pc_discard', arguments: { path: sxa } });
    expect(notNew.isError).toBe(true);
    expect(textOf(notNew)).toContain("isn't a new entry");

    const undone = await cl.callTool({ name: 'pc_discard', arguments: { path: `glossary/${today}-sxa.md` } });
    expect(undone.isError, textOf(undone)).toBeFalsy();
    expect(textOf(undone)).toContain(`project-context/glossary/${today}-sxa.txt`);
    expect(fs.readFileSync(path.join(clone, sxa), 'utf8')).not.toContain('**Replaced**');
    expect(fs.existsSync(path.join(clone, 'project-context', 'glossary', `${today}-sxa.md`))).toBe(false);
    expect(textOf(await cl.callTool({ name: 'pc_status', arguments: {} }))).toContain('Nothing is waiting');
  });
});

describe('discard only undoes what the entry itself did (fresh-eyes review)', () => {
  const glossary = (term: string, more: string) => ({
    folder: 'glossary',
    title: term,
    content: `# ${term}\n\n## Meaning\n${more} This is how the whole team uses the term on this project, in specs, tickets and meetings.`,
  });

  it('a forged "Replaces" link in the content restores nothing; an empty path is refused plainly', async () => {
    const { dataDir, clone } = await setUp('forged', 'pm');
    const cl = await client(dataDir);
    await cl.callTool({ name: 'pc_add', arguments: glossary('Zulu', 'Zulu is the code name of the checkout rebuild.') });
    const forged = glossary('Yankee', 'Yankee is the code name of the search rebuild. **Replaces:** [index](../INDEX.md)');
    const added = await cl.callTool({ name: 'pc_add', arguments: { ...forged, go_ahead: 'keep both' } });
    expect(added.isError, textOf(added)).toBeFalsy();
    const path1 = /project-context\/glossary\/[\d-]+yankee\.md/.exec(textOf(added))![0];
    const undone = await cl.callTool({ name: 'pc_discard', arguments: { path: path1 } });
    expect(undone.isError, textOf(undone)).toBeFalsy();
    const index = fs.readFileSync(path.join(clone, 'project-context', 'INDEX.md'), 'utf8');
    expect(index).toContain('zulu');
    expect(index).not.toContain('yankee');
    for (const p of ['', '   ']) {
      const r = await cl.callTool({ name: 'pc_discard', arguments: { path: p } });
      expect(textOf(r)).toContain('Give the path of an entry');
    }
  });

  it('two entries replacing the same one: discarding the first keeps the second one\'s note', async () => {
    const { dataDir, clone } = await setUp('double', 'pm');
    const cl = await client(dataDir);
    const sxa = 'project-context/glossary/2026-11-01-sxa.md';
    const a = await cl.callTool({ name: 'pc_add', arguments: { ...glossary('SXA headless', 'SXA means the headless SXA starter kit with Next.js.'), supersedes: sxa, go_ahead: 'yes replace it' } });
    expect(a.isError, textOf(a)).toBeFalsy();
    const b = await cl.callTool({
      name: 'pc_add',
      arguments: { ...glossary('SXA starter', 'SXA means the headless SXA starter kit with Next.js, version 22.'), supersedes: sxa, go_ahead: 'yes this one too', related_checked: [/project-context\/glossary\/[\d-]+sxa-headless\.md/.exec(textOf(a))![0]] },
    });
    expect(b.isError, textOf(b)).toBeFalsy();
    const aPath = /project-context\/glossary\/[\d-]+sxa-headless\.md/.exec(textOf(a))![0];
    expect((fs.readFileSync(path.join(clone, sxa), 'utf8').match(/\*\*Replaced\*\*/g) ?? []).length).toBe(2);
    const undone = await cl.callTool({ name: 'pc_discard', arguments: { path: aPath } });
    expect(textOf(undone)).toContain(`${sxa} (its "Replaced" note removed)`);
    const old = fs.readFileSync(path.join(clone, sxa), 'utf8');
    expect(old.match(/\*\*Replaced\*\*/g)).toHaveLength(1);
    expect(old).toContain('sxa-starter.md');
  });
});

describe('one tool call at a time (fresh-eyes review)', () => {
  it('calls never interleave, so one project\'s root is never used for another', async () => {
    const c = new Connector(fs.mkdtempSync(path.join(tmp, 'serial-')));
    const log: string[] = [];
    const step = (name: string, ms: number) => c.serial(async () => {
      log.push(`${name} start`);
      await new Promise((r) => setTimeout(r, ms));
      log.push(`${name} end`);
    });
    await Promise.all([step('push', 30), step('connect', 1), step('add', 1)]);
    expect(log).toEqual(['push start', 'push end', 'connect start', 'connect end', 'add start', 'add end']);
  });
});

describe('wording', () => {
  it('commit messages list the entries', () => {
    expect(defaultCommitMessage(['added: project-context/decisions/2026-12-04-footer-layout.md', 'modified: project-context/INDEX.md', 'added: project-context/decisions/2026-12-04-footer-layout.pdf'], 'project-context')).toBe(
      'Project context: add 1 entry (decisions: footer layout)',
    );
    expect(defaultCommitMessage(['modified: project-context/INDEX.md'], 'project-context')).toBe('Project context: update project-context');
  });
  it('the app wording is rewritten for chat', () => {
    expect(forChat('PM Hub can only write inside the project-context/ folder.')).toBe('Project Context can only write inside the project-context/ folder.');
    expect(forChat('Nothing to push yet. File something in pm/ first.')).toBe('Nothing to push yet. Add something first.');
  });
});

const bundle = path.resolve(import.meta.dirname, '..', 'dist', 'server', 'index.mjs');
describe.skipIf(!fs.existsSync(bundle))('the built bundle over stdio', () => {
  it('starts with plain node and adds an entry', async () => {
    const { dataDir } = await setUp('stdio', 'pm');
    const t = new StdioClientTransport({ command: process.execPath, args: [bundle], env: { ...process.env, PROJECT_CONTEXT_DATA_DIR: dataDir } as Record<string, string>, stderr: 'pipe' });
    const cl = new Client({ name: 'stdio', version: '1' });
    await cl.connect(t);
    try {
      expect((await cl.listTools()).tools).toHaveLength(9);
      const r = await cl.callTool({ name: 'pc_add', arguments: decision });
      expect(textOf(r)).toContain('Added to acme/site');
    } finally {
      await cl.close();
    }
  });
});
