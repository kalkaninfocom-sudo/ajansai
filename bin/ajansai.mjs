#!/usr/bin/env node
/**
 * ajansai — CLI dispatcher for the AjansAI engine.
 *
 * Subcommands:
 *   briefing [flags]   run the all-agent briefing (flags passed through)
 *   bot                start the Telegram cockpit bot (long-running)
 *   scheduler [--once <task>]  start the cron scheduler (long-running)
 *   setup              first-run helper (env + config summary)
 *   check              health check (exit 1 on failure)
 *   list               print pending basket items
 *   approve <id>       approve a basket item
 *   reject <id>        reject a basket item
 *   help               this help
 */
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);

const HELP = `ajansai — config-driven autonomous social-media agency engine

Usage: ajansai <command> [args]

Commands:
  briefing [flags]        Run the all-agent daily briefing
  bot                     Start the Telegram cockpit bot (long-running)
  scheduler [--once <t>]  Start the cron scheduler, or run one task now
  setup                   First-run helper: check env + summarize config
  check                   Health check (exits non-zero on failure)
  list                    Print pending basket items
  approve <id>            Approve a basket item
  reject <id>             Reject a basket item
  help                    Show this help

Examples:
  ajansai setup
  ajansai check
  ajansai list
  ajansai approve main-abc-1234
  ajansai scheduler --once briefing
`;

/** Spawn `node <script>` inheriting stdio; resolves with the exit code. */
function run(script, args = []) {
  return new Promise((resolve) => {
    const child = spawn('node', [join(ROOT, script), ...args], { cwd: ROOT, stdio: 'inherit', env: process.env });
    child.on('error', (e) => { console.error(`✗ failed to run ${script}: ${e.message}`); resolve(1); });
    child.on('close', (code) => resolve(code ?? 0));
  });
}

async function main() {
  switch ((cmd || 'help').toLowerCase()) {
    case 'briefing': process.exit(await run('src/briefing.mjs', rest)); break;
    case 'bot': process.exit(await run('src/telegram-bot.mjs', rest)); break;
    case 'scheduler': process.exit(await run('src/scheduler.mjs', rest)); break;
    case 'setup': process.exit(await run('scripts/setup.mjs', rest)); break;
    case 'check': process.exit(await run('scripts/check.mjs', rest)); break;

    case 'list': {
      const { listBasket } = await import(pathToFileURL(join(ROOT, 'src', 'basket.mjs')).href);
      const items = listBasket({ status: 'pending' });
      if (!items.length) { console.log('Basket is empty (no pending items).'); break; }
      console.log(`Pending (${items.length}):`);
      for (const it of items) console.log(`  ${it.id}  [${it.type}]  ${it.title}`);
      break;
    }

    case 'approve':
    case 'reject': {
      const id = rest[0];
      if (!id) { console.error(`Usage: ajansai ${cmd} <id>`); process.exit(1); }
      const { setStatus } = await import(pathToFileURL(join(ROOT, 'src', 'basket.mjs')).href);
      const status = cmd === 'approve' ? 'approved' : 'rejected';
      const it = setStatus(id, status);
      if (it) console.log(`${status === 'approved' ? '✓ approved' : '✗ rejected'}: ${it.title} (${it.id})`);
      else { console.error(`Not found: ${id}`); process.exit(1); }
      break;
    }

    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      break;

    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error('[ajansai] fatal:', e.message); process.exit(1); });
}
