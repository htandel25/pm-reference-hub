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
});
