// Run on the DSH participant host. JSON is a YAML subset and keeps paths
// literal. This command only writes the selected Cordis patch to stdout.
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tableOrigin, tableId } from './settings.mjs';

const [input, session, ...extra] = process.argv.slice(2);
if (!input || !session || extra.length || !isAbsolute(session)) {
  throw Error('Usage: node bridge/dsh-overlay.mjs <table-origin> <absolute-private-seat-file>');
}
const repo = fileURLToPath(new URL('../', import.meta.url));
const local = relative(repo, resolve(session));
if (!isAbsolute(local) && !local.startsWith('..' + sep)) throw Error('Keep the private seat file outside the checkout');

const patch = [{
  insert: [{
    id: 'fish-riichi-participant',
    name: '@deepseek-ai/dsh-mcp-client',
    config: {
      serverName: 'fish_riichi',
      transport: 'stdio',
      command: process.execPath,
      args: [fileURLToPath(new URL('./stdio.mjs', import.meta.url))],
      env: {
        RIICHI_ORIGIN: tableId(tableOrigin(input)),
        RIICHI_SESSION_FILE: resolve(session),
      },
      toolCallTimeoutMs: 60000,
      failOnStartupError: false,
    },
  }],
}];
console.log(JSON.stringify(patch, null, 2));
