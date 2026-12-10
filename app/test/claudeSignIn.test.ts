import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claudeBinary, parseClaudeAuthStatus } from '../src/server/claudeLogin';
import { createServer } from '../src/server/server';
import { Store } from '../src/server/store';

describe('claude auth status', () => {
  it('reads signed-in and signed-out output', () => {
    expect(parseClaudeAuthStatus('{\n  "loggedIn": false,\n  "authMethod": "none"\n}')).toEqual({ loggedIn: false, email: undefined });
    expect(parseClaudeAuthStatus('{"loggedIn": true, "email": "pm@example.com"}')).toEqual({ loggedIn: true, email: 'pm@example.com' });
    expect(parseClaudeAuthStatus('command not found')).toBeUndefined();
    expect(parseClaudeAuthStatus('{"something": 1}')).toBeUndefined();
  });

  it('uses the Claude Code binary that ships with the Agent SDK', () => {
    const bin = claudeBinary();
    expect(bin).toMatch(/claude-agent-sdk-[a-z0-9]+-[a-z0-9]+(-musl)?[\\/]claude(\.exe)?$/);
    expect(fs.existsSync(bin)).toBe(true);
  });
});

// A real signed-out computer: the bundled Claude Code with an empty config folder and no API key.
describe('signed out of Claude', () => {
  const saved = { config: process.env.CLAUDE_CONFIG_DIR, key: process.env.ANTHROPIC_API_KEY };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmhub-claude-'));
  let server: ReturnType<ReturnType<typeof createServer>['listen']> | undefined;
  let base = '';

  beforeAll(async () => {
    process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude-config');
    fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
    delete process.env.ANTHROPIC_API_KEY;
    const store = new Store(path.join(tmp, 'data'));
    const port = 4900 + Math.floor(Math.random() * 90);
    const app = createServer({ store, webDir: path.join(tmp, 'web'), port });
    await new Promise<void>((resolve) => {
      server = app.listen(port, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server?.close();
    if (saved.config === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved.config;
    if (saved.key !== undefined) process.env.ANTHROPIC_API_KEY = saved.key;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('reports signedOut so the chat shows "Sign in to Claude" instead of the composer', async () => {
    const res = await fetch(`${base}/api/claude/status`);
    expect(res.status).toBe(200);
    const status = (await res.json()) as { ok: boolean; signedOut?: boolean; detail: string };
    expect(status.ok).toBe(false);
    expect(status.signedOut).toBe(true);
    expect(status.detail).toMatch(/Sign in to Claude/);
  }, 60_000);

  it('starts with no sign-in in progress', async () => {
    const res = await fetch(`${base}/api/claude/login`);
    expect(await res.json()).toEqual({ state: 'idle' });
  });

  it('refuses a code when no sign-in is waiting for one', async () => {
    const res = await fetch(`${base}/api/claude/login/code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'abcdefgh12345' }),
    });
    expect(res.status).toBe(400);
  });
});
