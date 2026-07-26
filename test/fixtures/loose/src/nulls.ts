// Costs strictNullChecks: a possibly-undefined value used directly.
export function firstUpper(items: string[]): string {
  const first: string = items[0];
  return first.toUpperCase();
}
export function find(m: Map<string, number>, k: string): number {
  const v: number = m.get(k);
  return v + 1;
}
