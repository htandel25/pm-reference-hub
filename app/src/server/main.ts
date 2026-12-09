import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from './server.js';
import { Store } from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}

/** Start PM Hub. Exported so an Electron shell can call it later and load the returned URL in a window. */
export async function startPmHub(opts: { port?: number; dataDir?: string; webDir?: string } = {}): Promise<{ url: string; close: () => void }> {
  const store = new Store(opts.dataDir);
  let port = opts.port ?? Number(process.env.PM_HUB_PORT || 4823);
  for (let i = 0; i < 20 && !(await portFree(port)); i++) port++;
  const webDir = opts.webDir ?? path.resolve(here, '..', 'web');
  const app = createServer({ store, webDir, port });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s));
  });
  server.requestTimeout = 0; // chats and clones stream for a long time
  const url = `http://127.0.0.1:${port}/`;
  return { url, close: () => server.close() };
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  const { url } = await startPmHub();
  console.log(`\n  PM Hub is running at ${url}\n  Keep this window open while you use it. Press Ctrl+C to stop.\n`);
  if (process.argv.includes('--open')) {
    const { default: open } = await import('open');
    await open(url).catch(() => {});
  }
}
