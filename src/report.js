'use strict';
// Rendering. The ordering is the product, so the text has to make the ordering obvious.

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function text(r) {
  const L = [];
  L.push(`tsconfig-doctor  ${r.config}  in ${r.project}`);
  L.push('');
  L.push(`Baseline: ${plural(r.baseline.errors, 'error', 'errors')} in ` +
         `${plural(r.baseline.files, 'file', 'files')} as the project stands today.`);
  if (r.strict) {
    L.push(`\`strict\` is on, so ${r.impliedByStrict.length} flags in its family are already active.`);
  }
  if (r.alreadyOn.length) {
    L.push(`Already enabled explicitly: ${r.alreadyOn.join(', ')}.`);
  }
  L.push('');

  if (!r.adoptionPath.length) {
    L.push('Nothing left to measure. Every candidate flag is already on.');
    return L.join('\n');
  }

  L.push('Adoption path, cheapest first. Each number is the errors that flag ADDS,');
  L.push('measured by running tsc with only that flag changed.');
  L.push('');
  const w = Math.max(...r.adoptionPath.map((f) => f.flag.length));
  for (const [i, f] of r.adoptionPath.entries()) {
    const free = f.newErrors === 0 ? '  <- free, turn this on now' : '';
    L.push(`${String(i + 1).padStart(2)}. ${f.flag.padEnd(w)}  ` +
           `${String(f.newErrors).padStart(5)} new errors in ` +
           `${String(f.filesAffected).padStart(4)} files${free}`);
    if (f.measuredWithPrerequisite) {
      L.push(`    ${' '.repeat(w)}  measured with ${f.measuredWithPrerequisite} enabled, ` +
             'which it needs to report anything at all');
    }
  }
  L.push('');

  const free = r.adoptionPath.filter((f) => f.newErrors === 0);
  if (free.length) {
    L.push(`${free.length} flag${free.length === 1 ? '' : 's'} cost nothing: ` +
           `${free.map((f) => f.flag).join(', ')}.`);
    L.push('Enable those in one commit. There is no migration to plan.');
    L.push('');
  }

  const worst = r.adoptionPath[r.adoptionPath.length - 1];
  if (worst && worst.newErrors > 0) {
    L.push(`Most expensive: ${worst.flag}, ${plural(worst.newErrors, 'error', 'errors')} across ` +
           `${plural(worst.filesAffected, 'file', 'files')}.`);
    if (worst.topFiles.length) {
      L.push('  concentrated in:');
      for (const f of worst.topFiles) L.push(`    ${String(f.errors).padStart(5)}  ${f.file}`);
    }
    L.push('');
  }

  L.push('Detail per flag:');
  L.push('');
  for (const f of r.adoptionPath) {
    L.push(`${f.flag}  (${f.family})`);
    L.push(`  ${f.why}`);
    L.push(`  cost: ${plural(f.newErrors, 'new error', 'new errors')} in ` +
           `${plural(f.filesAffected, 'file', 'files')}`);
    if (f.topCodes.length) {
      L.push(`  codes: ${f.topCodes.map((c) => `${c.code} x${c.errors}`).join(', ')}`);
    }
    L.push('');
  }

  if (r.unmeasured.length) {
    L.push('Could not measure:');
    for (const f of r.unmeasured) {
      L.push(`  ${f.flag}: ${f.timedOut ? 'timed out' : f.reason}`);
    }
    L.push('');
    L.push('These are reported as unmeasured rather than as zero cost, because a flag whose');
    L.push('type check failed to run is not a flag that is free.');
    L.push('');
  }

  L.push('Adopt them one at a time. type-debt-ratchet can hold the line on each:');
  L.push('  https://github.com/JesseRWeigel/type-debt-ratchet');
  return L.join('\n');
}

function markdown(r) {
  const L = [];
  L.push(`## tsconfig-doctor: \`${r.config}\``);
  L.push('');
  L.push(`Baseline: **${r.baseline.errors} errors** in ${r.baseline.files} files.`);
  L.push('');
  L.push('| # | Flag | New errors | Files | Family |');
  L.push('|--:|---|--:|--:|---|');
  for (const [i, f] of r.adoptionPath.entries()) {
    L.push(`| ${i + 1} | \`${f.flag}\` | ${f.newErrors} | ${f.filesAffected} | ${f.family} |`);
  }
  L.push('');
  const free = r.adoptionPath.filter((f) => f.newErrors === 0);
  if (free.length) {
    L.push(`**Free today:** ${free.map((f) => `\`${f.flag}\``).join(', ')}`);
    L.push('');
  }
  if (r.unmeasured.length) {
    L.push(`**Unmeasured:** ${r.unmeasured.map((f) => `\`${f.flag}\` (${f.reason})`).join(', ')}`);
  }
  return L.join('\n');
}

module.exports = { text, markdown };
