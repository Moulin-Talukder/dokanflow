'use strict';
// Shared by the startup files. Passenger loads those with require(), so they must be
// CommonJS; the apps themselves are ES modules and are loaded with import().
const { chmodSync, existsSync, mkdirSync, statSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const v8 = require('node:v8');

/** Private files: settings, generated PDFs and the job log. Outside every web folder. */
const DATA_DIR = join(homedir(), 'dokanflow-data');

function fail(message) {
  console.error(`DokanFlow cannot start: ${message}`);
  process.exit(1);
}

function prepare(name, { needsSettings, heapMb }) {
  // New files (PDFs, logs) are readable only by this account.
  process.umask(0o077);
  // Libraries' notes to developers only fill the log here.
  process.noDeprecation = true;
  // The bundles hold production dependencies only.
  process.env.NODE_ENV = 'production';

  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 24 || (major === 24 && minor < 15)) {
    fail(`Node.js 24.15 or newer is needed, this is ${process.version}`);
  }

  if (needsSettings) {
    mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    chmodSync(DATA_DIR, 0o700);
    const file = process.env.DOKANFLOW_ENV_FILE || join(DATA_DIR, 'server.env');
    if (!existsSync(file)) fail(`the settings file is missing: ${file}`);
    // An upload leaves it readable by other accounts on the same server.
    if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
    process.env.DOKANFLOW_ENV_FILE = file;
    process.env.STORAGE_DIR ||= join(DATA_DIR, 'storage');
  }

  // The limit can only be given when Node starts, so all that is left here is to check.
  const limit = Math.round(v8.getHeapStatistics().heap_size_limit / 1024 / 1024);
  const limited = limit <= heapMb * 1.5;
  if (!limited) {
    console.warn(
      `DokanFlow ${name}: no memory limit (Node may use ${limit} MB). ` +
        `Set NODE_OPTIONS to --max-old-space-size=${heapMb} for this app in cPanel.`,
    );
  }
  return { limit };
}

module.exports = { DATA_DIR, fail, prepare };
