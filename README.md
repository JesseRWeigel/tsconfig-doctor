# tsconfig-doctor

Measures what each TypeScript strictness flag would actually cost you, instead of telling you to
turn on `strict` and good luck.

It runs `tsc` once per candidate flag with only that flag changed, counts the errors each one
**adds** over your current baseline, and orders them cheapest first. The output is an adoption
path, not a lecture.

**[Read this on the web](https://jesserweigel.github.io/tsconfig-doctor/)**

## Measured on a real project

`HunterPath`, a React game already running with `strict: true`:

```
Baseline: 0 errors in 0 files as the project stands today.
`strict` is on, so 8 flags in its family are already active.

Adoption path, cheapest first.

 1. noFallthroughCasesInSwitch     0 new errors in  0 files  <- free, turn this on now
 2. noImplicitReturns              2 new errors in  2 files
 3. noImplicitOverride             3 new errors in  1 files
 4. noUnusedParameters             5 new errors in  4 files
 5. exactOptionalPropertyTypes    11 new errors in  9 files
 6. noPropertyAccessFromIndexSignature  17 new errors in  7 files
 7. noUnusedLocals                53 new errors in  6 files
 8. noUncheckedIndexedAccess      62 new errors in 15 files

Most expensive: noUncheckedIndexedAccess, 62 errors across 15 files.
  concentrated in:
       13  client/src/hooks/useItemUsage.ts
       13  client/src/lib/game/questSystem.ts
        7  client/src/hooks/useCombatEngine.ts
```

One flag is free today. The most expensive one is concentrated in four files, which turns a vague
"we should tighten this up" into an afternoon with a known shape.

## Two things it gets right that are easy to get wrong

**`strict` is an umbrella, not a flag.** Turning it on turns on eight others, so a project with
`strict: true` already has `noImplicitAny` and the rest. Listing those as candidates would invent
work that does not exist. A flag explicitly set back to `false` under `strict` is real work again,
and is reported as such.

**A flag's cost is what it ADDS.** A project with 400 existing errors is not charged 400 for every
flag. The baseline is measured once and subtracted, matching errors by file, code and normalised
message, and counting duplicates so a file going from one of an error to three is real new debt.

## A flag that needs a prerequisite is not free

Running the tool on its own fixture exposed this, and it is the most useful thing in here.

`noUncheckedIndexedAccess` measured **zero new errors**. That looks like a free win, and it would
have sorted to the top of the adoption path. It is false: without `strictNullChecks`, `items[0]`
is already just `T`, so adding `undefined` to the index signature changes nothing. Enable the
prerequisite and the same flag becomes one of the most expensive on the list.

Three flags do nothing, or are refused outright, without `strictNullChecks`:
`strictPropertyInitialization`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`.
Each is measured with its prerequisite enabled, and the report says so on the line.

`exactOptionalPropertyTypes` exposed a second bug. `tsc` refuses it without `strictNullChecks` by
emitting the configuration error `TS5052`, which the parser counted as one code error and listed
the flag in the adoption path at a price of 1. Configuration diagnostics are now recognised as
configuration: a run producing only those is reported as unmeasured, not as cheap.

## Using it

```bash
npx tsconfig-doctor                      # the project in the current directory
npx tsconfig-doctor ../my-app --format md
npx tsconfig-doctor --only noUncheckedIndexedAccess,exactOptionalPropertyTypes
```

| Option | Effect |
|---|---|
| `--config <name>` | Config filename inside the project. Default `tsconfig.json` |
| `--format text\|md\|json` | `md` is sized for a PR comment |
| `--only <flags>` | Measure a subset, useful on a large codebase |
| `--tsc <command>` | How to invoke tsc. Defaults to the project's own binary |
| `--timeout <sec>` | Per-check timeout, default 600 |
| `--out <file>` | Write the report to a file |

Exit `0` measured, `1` the baseline type check did not run so nothing is measurable, `2` bad usage.

**It never edits your `tsconfig.json`.** Each check writes a temporary config that `extends` yours
and overrides one flag, then deletes it, so an interrupted run cannot leave your project altered.
The temp file sits beside the original because `extends` and `include` resolve relative to the
config's own directory.

**It uses your project's own `tsc`** when `node_modules/.bin/tsc` exists, so the numbers come from
the version you actually pin.

## Cost

One full type check per candidate flag, sixteen of them, plus one baseline. On a large monorepo
that is real time, so `--only` exists. There is no cheaper honest way: the whole product is a set
of measured numbers, and inferring them from the config would be the lecture this tool replaces.

## Pairs with type-debt-ratchet

This tells you what a flag costs.
[type-debt-ratchet](https://github.com/JesseRWeigel/type-debt-ratchet) lets you turn it on with
the existing errors recorded as a baseline and fail CI only on new ones. Measure, adopt, hold the
line.

## Status

Verified 2026-07-26.

```
$ bash scripts/verify.sh
1. unit suite
  ok    pass 13 unit tests

2. measured against a real fixture with real tsc
  ok    the measurement run completed
  ok    every flag's measured cost matches the fixture's known cost

3. a flag that needs a prerequisite is not reported as free
  ok    noUncheckedIndexedAccess is measured with its prerequisite

4. a broken type-check command is not reported as zero cost
  ok    a broken tsc fails the run instead of measuring zeros (exit 1)

5 passed, 0 failed
VERIFY OK
```

The fixture project has a **known** cost per flag: four unannotated parameters, one unused local
plus one more, one fall-through, one unsound `Map.get`. The verify asserts the exact numbers,
because a change that silently made every flag look free would pass any test that only checked the
tool ran. It also asserts that something genuinely free is still reported as free, so the tool
cannot pass by being uniformly pessimistic.

## Limitations

- **Flags are measured one at a time.** Real interactions exist: two flags together can produce
  fewer errors than the sum, because one masks the other's diagnostics. The adoption path is a
  guide to order, not an additive budget.
- **`extends` resolution is deliberately shallow.** compilerOptions are merged along the chain,
  and `paths`, `references` and conditional exports are not resolved. `tsc` is the authority on
  everything else because `tsc` does the measuring.
- **Project references are not walked.** A solution-style config that only lists `references`
  will measure nothing. Point it at the leaf configs.
- The flag list is the 16 worth measuring, not every compiler option. Flags with no plausible
  error cost, and emit-related options, are out of scope.

## License

MIT.
