'use strict';
// Shared by the startup files. Passenger loads those with require(), so they must be
// CommonJS; the apps themselves are ES modules and are loaded with import().
const { chmodSync, existsSync, mkdirSync, statSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

/** Private files: settings, generated PDFs and the job log. Outside every web folder. */
const DATA_DIR = join(homedir(), 'dokanflow-data');

function fail(message) {
  console.error(`DokanFlow cannot start: ${message}`);
  process.exit(1);
}

const FLAG = /^--max[-_]old[-_]space[-_]size(?:=(\d+))?$/;

/**
 * The --max-old-space-size Node was started with, in MB, or null. Node reads NODE_OPTIONS
 * first and the command line after it, and the last value wins. V8's heap_size_limit
 * cannot tell: it adds the young generation, whose size depends on the server's memory.
 */
function oldSpaceLimitMb(execArgv, nodeOptions) {
  const args = [...(nodeOptions || '').split(/\s+/).filter(Boolean), ...execArgv];
  let limit = null;
  args.forEach((arg, i) => {
    const match = FLAG.exec(arg);
    if (!match) return;
    const value = Number(match[1] ?? args[i + 1]);
    if (Number.isInteger(value) && value > 0) limit = value;
  });
  return limit;
}

/** `hint` says where this program's limit is set: cPanel for the apps, the cron command for jobs. */
function prepare(name, { needsSettings, hint }) {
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
  const limit = oldSpaceLimitMb(process.execArgv, process.env.NODE_OPTIONS);
  if (limit === null) console.warn(`DokanFlow ${name}: no memory limit was given. ${hint}`);
  return { limit };
}

/** For the start line in the log. */
function describeLimit(limit) {
  return limit === null ? 'no memory limit' : `memory limit ${limit} MB`;
}

module.exports = { DATA_DIR, describeLimit, fail, oldSpaceLimitMb, prepare };
