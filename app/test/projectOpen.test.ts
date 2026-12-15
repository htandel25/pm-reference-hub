import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// PM Hub built into a project: the settings file developers commit, and the one line PMs paste.
// The same text appears on the setup page, in the README, in the scripts and in the template; keep them in step.

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(repoRoot, f), 'utf8').replace(/\r\n/g, '\n');

const WIN = "$env:PMHUB_REPO='your-org/your-repo'; irm https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.ps1 | iex";
const MAC = 'curl -fsSL https://raw.githubusercontent.com/htandel25/pm-reference-hub/main/open.sh | bash -s your-org/your-repo';

describe('PM Hub in a project', () => {
  it('the template turns on the plugin this repo publishes, from this repo', () => {
    const market = JSON.parse(read('.claude-plugin/marketplace.json')) as { name: string; plugins: { name: string }[] };
    const plugin = JSON.parse(read('plugin/pm-hub/.claude-plugin/plugin.json')) as { name: string };
    const settings = JSON.parse(read('project-template/.claude/settings.json')) as {
      extraKnownMarketplaces: Record<string, { source: { source: string; repo: string } }>;
      enabledPlugins: Record<string, boolean>;
    };
    expect(settings.extraKnownMarketplaces[market.name].source).toEqual({ source: 'github', repo: 'htandel25/pm-reference-hub' });
    expect(settings.enabledPlugins[`${plugin.name}@${market.name}`]).toBe(true);
    expect(Object.keys(settings).sort()).toEqual(['enabledPlugins', 'extraKnownMarketplaces']);
    // pm.sh, the guard and the open scripts recognise a PM Hub project by this exact key.
    for (const f of ['plugin/pm-hub/scripts/pm.sh', 'plugin/pm-hub/hooks/guard.awk', 'open.ps1', 'open.sh']) {
      expect(read(f)).toContain('pm-hub@pm-reference-hub');
    }
  });

  it('shows the same one-line open command on the setup page, in the README, the template notes and the scripts', () => {
    const page = read('index.html').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    for (const text of [page, read('project-template/README.md')]) {
      expect(text).toContain(WIN);
      expect(text).toContain(MAC);
    }
    const readme = read('README.md').replace(/\\\|/g, '|');
    expect(readme).toContain(WIN);
    expect(readme).toContain(MAC);
    expect(read('open.ps1')).toContain(WIN);
    expect(read('open.sh')).toContain(MAC);
  });

  it('keeps the setup page to its two options', () => {
    const tabs = read('index.html').match(/role="tab"/g) ?? [];
    expect(tabs).toHaveLength(2);
  });
});
