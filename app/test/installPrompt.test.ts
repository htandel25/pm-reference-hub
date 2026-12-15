import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(repoRoot, f), 'utf8').replace(/\r\n/g, '\n');

function decodeHtml(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

describe('PM install prompt', () => {
  const doc = read('docs/install-prompt.md').match(/```text\n([\s\S]*?)\n```/)?.[1];
  const page = read('index.html').match(/<pre id="install-prompt">([\s\S]*?)<\/pre>/)?.[1];

  it('is the same on the download page and in docs/install-prompt.md', () => {
    expect(doc).toBeTruthy();
    expect(page).toBeTruthy();
    expect(decodeHtml(page!)).toBe(doc);
  });

  it('uses the same install lines as the page and the installers', () => {
    const win = 'irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.ps1 | iex';
    const mac = 'curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/install.sh | bash';
    for (const text of [doc!, read('index.html')]) {
      expect(text).toContain(win);
      expect(text).toContain(mac);
    }
    expect(read('install.ps1')).toContain(win);
    expect(read('install.sh')).toContain(mac);
  });

  it('adds the PM Hub plugin to Claude Code, with the names the marketplace and plugin use', () => {
    const market = JSON.parse(read('.claude-plugin/marketplace.json')) as { name: string; plugins: { name: string; source: string }[] };
    const plugin = JSON.parse(read('plugin/pm-hub/.claude-plugin/plugin.json')) as { name: string };
    const id = `${plugin.name}@${market.name}`;
    expect(id).toBe('pm-hub@pm-reference-hub');
    expect(market.plugins.map((p) => p.name)).toContain(plugin.name);
    for (const line of [
      'claude plugin marketplace add htandel25/pm-reference-hub',
      `claude plugin marketplace update ${market.name}`,
      `claude plugin install ${id}`,
      'claude plugin marketplace add "https://github.com/htandel25/pm-reference-hub.git#htandel25/pm-chat-app"',
    ]) {
      expect(doc).toContain(line);
    }
    for (const cmd of ['/pm-connect', '/pm-status', '/pm-push']) {
      expect(doc).toContain(cmd);
      expect(read('index.html')).toContain(cmd);
    }
    // The one-line installers add it too, quietly, when Claude Code is there.
    for (const installer of ['install.ps1', 'install.sh']) {
      expect(read(installer)).toContain(`plugin install ${id}`);
      expect(read(installer)).toContain(`marketplace update ${market.name}`);
    }
  });

  it('has no separate plugin option on the page: it is part of the Claude Code option', () => {
    const page = read('index.html');
    expect(page.match(/role="tab"/g)?.length).toBe(2);
    expect(page).not.toContain('Use it inside Claude');
  });
});
