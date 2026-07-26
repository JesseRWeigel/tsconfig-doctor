'use strict';
// The flag model.
//
// Two things here are easy to get wrong and both change the numbers:
//
//   1. `strict` is an umbrella. Turning it on turns on eight other flags, so a project with
//      `strict: true` already has `noImplicitAny` and the rest, and reporting them as
//      "candidates" would invent work that does not exist. Conversely a project with
//      `strict: false` and `noImplicitAny: true` has that one flag on already.
//   2. A flag's cost is the errors it ADDS, not the errors present while it is on. A project
//      with 400 existing errors does not get charged 400 for every flag. The baseline is
//      measured once and subtracted from every candidate.

/** Flags that `strict: true` implies, per the TypeScript documentation. */
const STRICT_FAMILY = [
  'noImplicitAny',
  'noImplicitThis',
  'strictNullChecks',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'alwaysStrict',
  'useUnknownInCatchVariables',
];

/**
 * Every flag worth measuring, with why it matters. Ordered by how commonly teams adopt them
 * rather than alphabetically, so the report reads like an adoption path even before sorting.
 */
const CANDIDATES = [
  { flag: 'noImplicitAny', family: 'strict',
    why: 'Requires a type where one cannot be inferred. Usually the largest single cost and the largest single payoff.' },
  { flag: 'strictNullChecks', family: 'strict',
    why: 'null and undefined stop being assignable to everything. The flag that finds real crashes.' },
  { flag: 'noImplicitThis', family: 'strict',
    why: 'Flags `this` of an implied any type.' },
  { flag: 'strictFunctionTypes', family: 'strict',
    why: 'Checks function parameter types contravariantly. Catches unsound callback signatures.' },
  { flag: 'strictBindCallApply', family: 'strict',
    why: 'Type-checks bind, call and apply against the target signature.' },
  { flag: 'strictPropertyInitialization', family: 'strict',
    why: 'Class properties must be initialised or explicitly optional. Requires strictNullChecks.' },
  { flag: 'useUnknownInCatchVariables', family: 'strict',
    why: 'A catch variable becomes unknown rather than any, so it has to be narrowed.' },
  { flag: 'alwaysStrict', family: 'strict',
    why: 'Emits "use strict" and parses in strict mode. Usually free.' },
  { flag: 'noUnusedLocals', family: 'hygiene',
    why: 'Unused local variables become errors. Mechanical to fix, and mostly deletions.' },
  { flag: 'noUnusedParameters', family: 'hygiene',
    why: 'Unused parameters become errors. Prefix with an underscore to opt out per parameter.' },
  { flag: 'noImplicitReturns', family: 'hygiene',
    why: 'Every code path in a function returning a value must return one.' },
  { flag: 'noFallthroughCasesInSwitch', family: 'hygiene',
    why: 'A switch case that falls through becomes an error. Usually near-free and catches real bugs.' },
  { flag: 'noImplicitOverride', family: 'hygiene',
    why: 'Overriding a base member requires the override keyword.' },
  { flag: 'exactOptionalPropertyTypes', family: 'advanced',
    why: 'An optional property cannot be set to undefined explicitly. Frequently expensive.' },
  { flag: 'noUncheckedIndexedAccess', family: 'advanced',
    why: 'Index access yields T | undefined. Often the most expensive flag on array-heavy code.' },
  { flag: 'noPropertyAccessFromIndexSignature', family: 'advanced',
    why: 'Forces bracket access for index-signature properties.' },
];

/**
 * Which candidates are genuinely not yet enabled for this config.
 *
 * @param {object} compilerOptions the resolved compilerOptions object
 * @returns {{pending: object[], alreadyOn: string[], impliedByStrict: string[]}}
 */
function classify(compilerOptions = {}) {
  const strict = compilerOptions.strict === true;
  const pending = [];
  const alreadyOn = [];
  const impliedByStrict = [];

  for (const candidate of CANDIDATES) {
    const explicit = compilerOptions[candidate.flag];
    if (explicit === true) {
      alreadyOn.push(candidate.flag);
      continue;
    }
    // `strict: true` turns the family on unless a flag is explicitly set back to false.
    if (strict && STRICT_FAMILY.includes(candidate.flag) && explicit !== false) {
      impliedByStrict.push(candidate.flag);
      continue;
    }
    pending.push(candidate);
  }
  return { pending, alreadyOn, impliedByStrict };
}

/**
 * Flags whose measurement is meaningless in isolation, with the prerequisite named.
 *
 * strictPropertyInitialization does nothing without strictNullChecks: TypeScript reports
 * `error TS2564` only when null checking is on. Measuring it alone reports zero cost and
 * would put it first in the adoption path, which is wrong and would waste someone's day.
 */
const REQUIRES = {
  // Reports TS2564 only when null checking is on.
  strictPropertyInitialization: 'strictNullChecks',
  // Without strictNullChecks, `items[0]` is already just T, so adding undefined to the
  // index signature changes nothing and the flag measures as free. It is often the single
  // most expensive flag on array-heavy code, so reporting it as free would put it first in
  // the adoption path and cost someone a very bad day.
  noUncheckedIndexedAccess: 'strictNullChecks',
  // tsc refuses this one outright without strictNullChecks, emitting the config error
  // TS5052 rather than any code diagnostics.
  exactOptionalPropertyTypes: 'strictNullChecks',
};

// Diagnostics that describe the configuration rather than the code. A measurement that
// produces only these has not measured a flag's cost, it has been rejected, and counting
// them as errors would put a flag in the adoption path at an invented price.
const CONFIG_ERROR_CODES = new Set([
  'TS5052',  // Option 'x' cannot be specified without specifying option 'y'
  'TS5053',  // Option 'x' cannot be specified with option 'y'
  'TS5069',  // Option 'x' cannot be specified without specifying option 'y'
  'TS6046',  // Argument for 'x' option must be one of ...
  'TS5023',  // Unknown compiler option
  'TS5024',  // Compiler option requires a value
]);

module.exports = { CANDIDATES, STRICT_FAMILY, classify, REQUIRES, CONFIG_ERROR_CODES };
