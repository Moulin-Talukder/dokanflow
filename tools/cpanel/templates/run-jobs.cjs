'use strict';
// Background jobs, for cron: does what is due, then exits.
//   node --max-old-space-size=192 run-jobs.cjs                (regular run)
//   node --max-old-space-size=192 run-jobs.cjs --if-queued    (only if a job is waiting)
const { openSync, renameSync, rmSync, statSync, writeSync } = require('node:fs');
const { join } = require('node:path');
const { DATA_DIR, prepare } = require('./startup.cjs');

const LOCK_EXPIRES_MS = 15 * 60_000;
const LOG_MAX_BYTES = 1024 * 1024;

prepare('jobs', {
  needsSettings: true,
  hint: 'Start it with node --max-old-space-size=192 run-jobs.cjs, as in the cron commands (guide, step 7).',
});

// Two runs at once would be correct but would use twice the memory.
const lock = join(DATA_DIR, 'jobs.lock');
function takeLock() {
  try {
    writeSync(openSync(lock, 'wx'), String(process.pid));
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  }
}
function lockIsStale() {
  try {
    return Date.now() - statSync(lock).mtimeMs > LOCK_EXPIRES_MS;
  } catch {
    return true;
  }
}
if (!takeLock()) {
  // A killed run (out of memory, for example) leaves its lock behind.
  if (!lockIsStale()) process.exit(0);
  rmSync(lock, { force: true });
  if (!takeLock()) process.exit(0);
}
const regular = !process.argv.includes('--if-queued');
process.on('exit', (code) => {
  rmSync(lock, { force: true });
  // One line per regular run, so the log shows that cron works.
  if (regular) console.log(`${new Date().toISOString()} regular run, exit code ${code}`);
});

// Cron appends to this file; start a new one when it gets big and keep one old one.
const log = join(DATA_DIR, 'jobs.log');
try {
  if (statSync(log).size > LOG_MAX_BYTES) renameSync(log, `${log}.old`);
} catch {
  // No log yet.
}

import('./bundle/node_modules/@dokanflow/worker/dist/once.js').catch((error) => {
  console.error(error);
  process.exit(1);
});
