'use strict';
// The orchestration: measure the baseline, measure each pending flag, order the result.

const fs = require('node:fs');
const path = require('node:path');
const { classify, REQUIRES, CONFIG_ERROR_CODES } = require('./flags');
const { typeCheck, newErrors } = require('./measure');

/**
 * Read a tsconfig and follow its `extends` chain far enough to know which flags are set.
 *
 * Deliberately simple: it merges compilerOptions along the chain and does not resolve
 * `paths`, `references` or conditional exports. Getting the flag state right is all this
 * needs, and tsc itself is the authority on everything else because tsc does the measuring.
 */
function readConfig(configPath, seen = new Set()) {
  const abs = path.resolve(configPath);
  if (seen.has(abs)) return {};                       // a cycle in extends
  seen.add(abs);
  let raw;
  try {
    raw = fs.readFileSync(abs, 'utf8');
  } catch (err) {
    throw new Error(`cannot read ${abs}: ${err.message}`);
  }
  const json = parseJsonc(raw, abs);
  let inherited = {};
  if (typeof json.extends === 'string') {
    const target = resolveExtends(json.extends, path.dirname(abs));
    if (target) inherited = readConfig(target, seen);
  } else if (Array.isArray(json.extends)) {
    for (const e of json.extends) {
      const target = resolveExtends(e, path.dirname(abs));
      if (target) inherited = { ...inherited, ...readConfig(target, seen) };
    }
  }
  return { ...inherited, ...(json.compilerOptions || {}) };
}

function resolveExtends(spec, fromDir) {
  if (spec.startsWith('.')) {
    const direct = path.resolve(fromDir, spec);
    for (const candidate of [direct, `${direct}.json`, path.join(direct, 'tsconfig.json')]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    return null;
  }
  // A bare specifier resolves from node_modules. Missing is not fatal: tsc will complain
  // during the real measurement, and guessing wrong here would be worse than not guessing.
  try {
    return require.resolve(spec, { paths: [fromDir] });
  } catch {
    return null;
  }
}

/** tsconfig files allow comments and trailing commas, which JSON.parse does not. */
function parseJsonc(text, where) {
  const stripped = text
    .replace(/\\"|"(?:\\"|[^"])*"|(\/\/.*$)|(\/\*[\s\S]*?\*\/)/gm,
             (m, line, block) => (line || block ? '' : m))
    .replace(/,(\s*[}\]])/g, '$1');
  try {
    return JSON.parse(stripped);
  } catch (err) {
    throw new Error(`${where} is not valid JSON even after stripping comments: ${err.message}`);
  }
}

/**
 * Measure every pending flag.
 *
 * @param {object} opts
 * @param {(msg: string) => void} [opts.onProgress]
 */
async function diagnose({ projectDir, configName = 'tsconfig.json', tsc, onProgress = () => {},
                          only = null, timeoutMs = 600_000 }) {
  const configPath = path.join(projectDir, configName);
  const options = readConfig(configPath);
  const { pending: allPending, alreadyOn, impliedByStrict } = classify(options);
  const pending = only ? allPending.filter((c) => only.includes(c.flag)) : allPending;

  onProgress(`baseline: type-checking ${configName} as it stands`);
  const base = await typeCheck({ projectDir, configName, overrides: {}, tsc, timeoutMs });
  if (!base.ok) {
    throw new Error(
      `the baseline type check did not run: ${base.reason}\n` +
      'Every measurement is relative to this, so there is nothing meaningful to report ' +
      'until the project type-checks on its own terms.');
  }

  const results = [];
  for (const [i, candidate] of pending.entries()) {
    const prereq = REQUIRES[candidate.flag];
    const overrides = { [candidate.flag]: true };
    let withPrereq = false;
    // Measuring a flag that does nothing without its prerequisite would report zero cost and
    // sort it first, which is actively misleading. Enable the prerequisite and say so.
    if (prereq && options[prereq] !== true && options.strict !== true) {
      overrides[prereq] = true;
      withPrereq = true;
    }
    onProgress(`[${i + 1}/${pending.length}] ${candidate.flag}` +
               (withPrereq ? ` (with ${prereq}, which it needs to do anything)` : ''));
    const run = await typeCheck({ projectDir, configName, overrides, tsc, timeoutMs });
    if (!run.ok) {
      results.push({ ...candidate, measured: false, reason: run.reason, timedOut: run.killed });
      continue;
    }
    // A run that produced only configuration diagnostics has been rejected by tsc, not
    // measured. Counting those as code errors would list the flag at an invented price.
    const configErrors = run.errors.filter((e) => CONFIG_ERROR_CODES.has(e.code));
    if (configErrors.length && configErrors.length === run.errors.length) {
      results.push({
        ...candidate, measured: false, timedOut: false,
        reason: `tsc rejected the configuration: ${configErrors[0].code} ${configErrors[0].message}`,
      });
      continue;
    }
    const added = newErrors(base.errors, run.errors).filter((e) => !CONFIG_ERROR_CODES.has(e.code));
    const files = new Set(added.map((e) => e.file));
    const codes = {};
    for (const e of added) codes[e.code] = (codes[e.code] || 0) + 1;
    results.push({
      ...candidate,
      measured: true,
      measuredWithPrerequisite: withPrereq ? prereq : null,
      newErrors: added.length,
      filesAffected: files.size,
      topFiles: [...countBy(added, (e) => e.file)].sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([file, n]) => ({ file, errors: n })),
      topCodes: Object.entries(codes).sort((a, b) => b[1] - a[1]).slice(0, 4)
        .map(([code, n]) => ({ code, errors: n })),
    });
  }

  const measured = results.filter((r) => r.measured);
  measured.sort((a, b) => a.newErrors - b.newErrors ||
                          a.filesAffected - b.filesAffected ||
                          a.flag.localeCompare(b.flag));

  return {
    project: projectDir,
    config: configName,
    baseline: { errors: base.errors.length, files: new Set(base.errors.map((e) => e.file)).size },
    alreadyOn,
    impliedByStrict,
    strict: options.strict === true,
    adoptionPath: measured,
    unmeasured: results.filter((r) => !r.measured),
  };
}

function countBy(items, keyFn) {
  const m = new Map();
  for (const it of items) m.set(keyFn(it), (m.get(keyFn(it)) || 0) + 1);
  return m;
}

module.exports = { diagnose, readConfig, parseJsonc };
