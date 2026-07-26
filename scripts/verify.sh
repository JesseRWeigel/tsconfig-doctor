#!/usr/bin/env bash
# Verification for tsconfig-doctor.
#
# The unit suite covers the flag model and the diff maths. This also runs the real thing
# against a real fixture project with real tsc, because the whole product is a set of numbers
# and unit tests cannot tell you the numbers are right.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

pass=0; fail=0
ok()  { printf '  ok    %s\n' "$1"; pass=$((pass+1)); }
bad() { printf '  FAIL  %s\n' "$1"; fail=$((fail+1)); }

TSC="$PWD/node_modules/.bin/tsc"
[ -x "$TSC" ] || { echo "run npm install first: $TSC missing"; exit 1; }

echo "1. unit suite"
if npm test >/tmp/tcd-unit.log 2>&1; then
  ok "$(grep -oE 'pass [0-9]+' /tmp/tcd-unit.log | tail -1) unit tests"
else
  bad "unit suite"; tail -15 /tmp/tcd-unit.log | sed 's/^/        /'
fi

echo
echo "2. measured against a real fixture with real tsc"
OUT=/tmp/tcd-fixture.json
if node bin/tsconfig-doctor.js test/fixtures/loose --tsc "$TSC" --quiet --format json --out "$OUT" 2>/tmp/tcd-run.log; then
  ok "the measurement run completed"
else
  bad "measurement run failed"; tail -8 /tmp/tcd-run.log | sed 's/^/        /'
fi

# The fixture was written so each flag has a KNOWN cost. Asserting the actual numbers is the
# only way to catch a change that silently makes every flag look free.
if python3 - "$OUT" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
path = {f["flag"]: f for f in d["adoptionPath"]}
def need(flag, lo, hi):
    assert flag in path, f"{flag} missing from the adoption path"
    n = path[flag]["newErrors"]
    assert lo <= n <= hi, f"{flag}: expected {lo}..{hi} new errors, measured {n}"

assert d["baseline"]["errors"] == 0, f"fixture should start clean, got {d['baseline']}"
# src/implicit.ts has four unannotated parameters.
need("noImplicitAny", 4, 4)
# src/unused.ts has one unused local and one unused parameter; switchy.ts adds a local.
need("noUnusedLocals", 2, 2)
need("noUnusedParameters", 1, 1)
# switchy.ts falls through exactly once.
need("noFallthroughCasesInSwitch", 1, 1)
# nulls.ts: only the Map.get is unsound without noUncheckedIndexedAccess.
need("strictNullChecks", 1, 1)
# And WITH the prerequisite, the array index becomes unsound too, so this must not be free.
need("noUncheckedIndexedAccess", 1, 3)
assert path["noUncheckedIndexedAccess"]["measuredWithPrerequisite"] == "strictNullChecks", \
    "noUncheckedIndexedAccess must be measured with strictNullChecks or it reports as free"
# Something genuinely free must still be reported as free, or the tool is just pessimistic.
assert any(f["newErrors"] == 0 for f in d["adoptionPath"]), "no flag measured as free"
PY
then ok "every flag's measured cost matches the fixture's known cost"
else bad "measured costs do not match the fixture"; fi

echo
echo "3. a flag that needs a prerequisite is not reported as free"
# This is the defect that running the tool exposed: noUncheckedIndexedAccess measured 0 errors
# without strictNullChecks, because index access is already just T, so it sorted to the top of
# the adoption path while being one of the most expensive flags there is.
if node bin/tsconfig-doctor.js test/fixtures/loose --tsc "$TSC" --quiet --format json \
     --only noUncheckedIndexedAccess --out /tmp/tcd-one.json 2>/dev/null &&
   python3 -c "
import json,sys
d=json.load(open('/tmp/tcd-one.json'))
f=d['adoptionPath'][0]
assert f['newErrors'] > 0, 'measured as free, so the prerequisite was not applied'
assert f['measuredWithPrerequisite'] == 'strictNullChecks'
"; then ok "noUncheckedIndexedAccess is measured with its prerequisite"
else bad "prerequisite handling"; fi

echo
echo "4. a broken type-check command is not reported as zero cost"
# A command that cannot run must never look like the cheapest flag on the list.
out=$(node bin/tsconfig-doctor.js test/fixtures/loose --tsc "definitely-not-tsc" --quiet 2>&1)
rc=$?
if [ "$rc" -ne 0 ] && printf '%s' "$out" | grep -qi "baseline"; then
  ok "a broken tsc fails the run instead of measuring zeros (exit $rc)"
else
  bad "a broken tsc should fail the baseline, got exit $rc"
fi

echo
printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || { echo "VERIFY FAILED"; exit 1; }
echo "VERIFY OK"
