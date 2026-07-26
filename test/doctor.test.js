'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { classify, REQUIRES, CONFIG_ERROR_CODES, STRICT_FAMILY } = require('../src/flags');
const { parseDiagnostics, newErrors } = require('../src/measure');
const { readConfig, parseJsonc } = require('../src/doctor');
const report = require('../src/report');

test('strict:true means the family is already on, not pending', () => {
  const { pending, impliedByStrict } = classify({ strict: true });
  const names = pending.map((p) => p.flag);
  for (const f of STRICT_FAMILY) {
    assert.ok(!names.includes(f), `${f} should not be pending under strict:true`);
    assert.ok(impliedByStrict.includes(f), `${f} should be reported as implied`);
  }
  // The non-family flags are still genuinely pending.
  assert.ok(names.includes('noUnusedLocals'));
  assert.ok(names.includes('noUncheckedIndexedAccess'));
});

test('a flag explicitly set back to false under strict is pending again', () => {
  // strict:true turns noImplicitAny on, but an explicit false overrides it, so it is real work.
  const { pending, impliedByStrict } = classify({ strict: true, noImplicitAny: false });
  assert.ok(pending.map((p) => p.flag).includes('noImplicitAny'));
  assert.ok(!impliedByStrict.includes('noImplicitAny'));
});

test('an explicitly enabled flag is reported as already on', () => {
  const { pending, alreadyOn } = classify({ strict: false, noImplicitAny: true });
  assert.ok(alreadyOn.includes('noImplicitAny'));
  assert.ok(!pending.map((p) => p.flag).includes('noImplicitAny'));
});

test('every flag that needs strictNullChecks declares it', () => {
  // Found by running the tool: noUncheckedIndexedAccess measured as FREE without
  // strictNullChecks, because index access is already just T. Reporting it free would sort
  // it first in the adoption path while it is often the most expensive flag there is.
  for (const f of ['strictPropertyInitialization', 'noUncheckedIndexedAccess',
                   'exactOptionalPropertyTypes']) {
    assert.strictEqual(REQUIRES[f], 'strictNullChecks', `${f} must declare its prerequisite`);
  }
});

test('config diagnostics are recognised as configuration, not cost', () => {
  // TS5052 is "Option x cannot be specified without specifying option y". Counting it as a
  // code error put exactOptionalPropertyTypes in the adoption path at a price of 1.
  assert.ok(CONFIG_ERROR_CODES.has('TS5052'));
  assert.ok(!CONFIG_ERROR_CODES.has('TS7006'), 'TS7006 is a real code error');
  assert.ok(!CONFIG_ERROR_CODES.has('TS2322'), 'TS2322 is a real code error');
});

test('diagnostics parse with file, position, code and message', () => {
  const out = [
    "src/a.ts(4,14): error TS2322: Type 'string' is not assignable to type 'number'.",
    "src/b.ts(7,32): error TS2345: Argument of type 'number' is not assignable.",
    'this line is not a diagnostic',
    '',
  ].join('\n');
  const errs = parseDiagnostics(out);
  assert.strictEqual(errs.length, 2);
  assert.deepStrictEqual(
    { file: errs[0].file, line: errs[0].line, col: errs[0].col, code: errs[0].code },
    { file: 'src/a.ts', line: 4, col: 14, code: 'TS2322' });
});

test('cost is what a flag ADDS, so pre-existing errors are not charged twice', () => {
  const base = parseDiagnostics(
    "src/a.ts(1,1): error TS2322: Type 'string' is not assignable to type 'number'.");
  const after = parseDiagnostics([
    "src/a.ts(1,1): error TS2322: Type 'string' is not assignable to type 'number'.",
    "src/b.ts(2,2): error TS7006: Parameter 'x' implicitly has an 'any' type.",
  ].join('\n'));
  const added = newErrors(base, after);
  assert.strictEqual(added.length, 1, 'only the new error counts');
  assert.strictEqual(added[0].code, 'TS7006');
});

test('duplicate identical errors are counted, not deduplicated', () => {
  // A file going from one of an error to three is real new debt.
  const base = parseDiagnostics("src/a.ts(1,1): error TS7006: Parameter 'x' implicitly has an 'any' type.");
  const after = parseDiagnostics([
    "src/a.ts(1,1): error TS7006: Parameter 'x' implicitly has an 'any' type.",
    "src/a.ts(2,1): error TS7006: Parameter 'x' implicitly has an 'any' type.",
    "src/a.ts(3,1): error TS7006: Parameter 'x' implicitly has an 'any' type.",
  ].join('\n'));
  assert.strictEqual(newErrors(base, after).length, 2);
});

test('tsconfig comments and trailing commas parse', () => {
  const parsed = parseJsonc(`{
    // a line comment
    "compilerOptions": {
      /* a block comment */
      "strict": true,
      "target": "ES2022",
    },
  }`, 'inline');
  assert.strictEqual(parsed.compilerOptions.strict, true);
  assert.strictEqual(parsed.compilerOptions.target, 'ES2022');
});

test('a url inside a string is not mistaken for a comment', () => {
  const parsed = parseJsonc('{"compilerOptions":{"jsxImportSource":"https://esm.sh/react"}}', 'inline');
  assert.strictEqual(parsed.compilerOptions.jsxImportSource, 'https://esm.sh/react');
});

test('extends is followed and the child wins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tcd-'));
  fs.writeFileSync(path.join(dir, 'base.json'),
    JSON.stringify({ compilerOptions: { strict: true, target: 'ES2020' } }));
  fs.writeFileSync(path.join(dir, 'tsconfig.json'),
    JSON.stringify({ extends: './base.json', compilerOptions: { target: 'ES2022' } }));
  const opts = readConfig(path.join(dir, 'tsconfig.json'));
  assert.strictEqual(opts.strict, true, 'inherited from base');
  assert.strictEqual(opts.target, 'ES2022', 'child overrides base');
});

test('a cycle in extends terminates instead of hanging', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tcd-'));
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ extends: './b.json' }));
  fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ extends: './a.json' }));
  assert.doesNotThrow(() => readConfig(path.join(dir, 'a.json')));
});

test('the report names free flags and does not claim unmeasured ones are free', () => {
  const r = {
    project: '/p', config: 'tsconfig.json', strict: false,
    baseline: { errors: 3, files: 2 }, alreadyOn: [], impliedByStrict: [],
    adoptionPath: [
      { flag: 'alwaysStrict', family: 'strict', why: 'w', newErrors: 0, filesAffected: 0,
        topFiles: [], topCodes: [] },
      { flag: 'noImplicitAny', family: 'strict', why: 'w', newErrors: 40, filesAffected: 9,
        topFiles: [{ file: 'src/a.ts', errors: 20 }], topCodes: [{ code: 'TS7006', errors: 40 }] },
    ],
    unmeasured: [{ flag: 'exactOptionalPropertyTypes', reason: 'tsc rejected the configuration' }],
  };
  const out = report.text(r);
  assert.match(out, /alwaysStrict.*free/s);
  assert.match(out, /Could not measure/);
  assert.match(out, /exactOptionalPropertyTypes/);
  // The unmeasured flag must not appear in the numbered adoption path.
  const pathSection = out.slice(out.indexOf('Adoption path'), out.indexOf('Detail per flag'));
  assert.ok(!pathSection.includes('exactOptionalPropertyTypes'),
    'an unmeasured flag must not be listed as an adoption step');
  assert.match(report.markdown(r), /\| 1 \| `alwaysStrict` \| 0 \|/);
});
