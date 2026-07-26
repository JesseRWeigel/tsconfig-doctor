#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { diagnose } = require('../src/doctor');
const report = require('../src/report');

const USAGE = `tsconfig-doctor - measure what each TypeScript strictness flag would cost you

  tsconfig-doctor [project-dir] [options]

It runs tsc once per candidate flag with only that flag changed, counts the errors each one
ADDS over your current baseline, and orders them cheapest first. It never edits your
tsconfig.json: each run writes a temporary config that extends yours and is deleted after.

Options
  --config <name>     config filename inside the project (default: tsconfig.json)
  --format text|md|json
  --only <flags>      comma-separated flags to measure, instead of all of them
  --tsc <command>     how to invoke tsc (default: npx tsc, or the local binary if present)
  --timeout <sec>     per-check timeout (default: 600)
  --out <file>        write the report to a file
  --quiet             no progress on stderr
  -h, --help

Exit codes
  0  measured successfully
  1  the baseline type check did not run, so nothing is measurable
  2  bad usage

Examples
  tsconfig-doctor
  tsconfig-doctor ../my-app --format md
  tsconfig-doctor --only noUncheckedIndexedAccess,exactOptionalPropertyTypes
`;

function parseArgs(argv) {
  const o = { dir: '.', config: 'tsconfig.json', format: 'text', only: null,
              tsc: null, timeout: 600, out: null, quiet: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h' || a === '--help') { o.help = true; continue; }
    if (a === '--quiet') { o.quiet = true; continue; }
    if (a === '--config') { o.config = argv[++i]; continue; }
    if (a === '--format') { o.format = argv[++i]; continue; }
    if (a === '--only') { o.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean); continue; }
    if (a === '--tsc') { o.tsc = argv[++i]; continue; }
    if (a === '--timeout') { o.timeout = Number(argv[++i]); continue; }
    if (a === '--out') { o.out = argv[++i]; continue; }
    if (a.startsWith('-')) { throw new Error(`unknown option ${a}`); }
    rest.push(a);
  }
  if (rest.length > 1) throw new Error('pass at most one project directory');
  if (rest.length === 1) o.dir = rest[0];
  if (!['text', 'md', 'json'].includes(o.format)) {
    throw new Error(`--format must be text, md or json, got ${o.format}`);
  }
  if (!Number.isFinite(o.timeout) || o.timeout <= 0) throw new Error('--timeout must be a positive number');
  return o;
}

/** Prefer the project's own tsc, so the measurement uses the version the project pins. */
function resolveTsc(projectDir, override) {
  if (override) {
    const parts = override.split(' ').filter(Boolean);
    return { cmd: parts[0], args: parts.slice(1), how: override };
  }
  const local = path.join(projectDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  if (fs.existsSync(local)) return { cmd: local, args: [], how: `${local} (the project's own)` };
  return { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['tsc'], how: 'npx tsc' };
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (o.help) { process.stdout.write(USAGE); return; }

  const projectDir = path.resolve(o.dir);
  const configPath = path.join(projectDir, o.config);
  if (!fs.existsSync(configPath)) {
    process.stderr.write(`no ${o.config} in ${projectDir}\n`);
    process.exit(2);
  }
  const tsc = resolveTsc(projectDir, o.tsc);
  if (!o.quiet) process.stderr.write(`using ${tsc.how}\n`);

  let result;
  try {
    result = await diagnose({
      projectDir, configName: o.config, tsc, only: o.only,
      timeoutMs: o.timeout * 1000,
      onProgress: (m) => { if (!o.quiet) process.stderr.write(`  ${m}\n`); },
    });
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }

  const out = o.format === 'json' ? JSON.stringify(result, null, 2)
            : o.format === 'md' ? report.markdown(result)
            : report.text(result);
  if (o.out) {
    fs.writeFileSync(o.out, `${out}\n`);
    if (!o.quiet) process.stderr.write(`wrote ${o.out}\n`);
  } else {
    process.stdout.write(`${out}\n`);
  }
}

main().catch((err) => {
  process.stderr.write(`tsconfig-doctor crashed: ${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
