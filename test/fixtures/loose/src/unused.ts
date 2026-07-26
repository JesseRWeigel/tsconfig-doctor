// Costs noUnusedLocals and noUnusedParameters, and nothing else.
export function compute(input: number, unusedParam: number): number {
  const unusedLocal = 42;
  return input * 2;
}
