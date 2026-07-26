// Costs noFallthroughCasesInSwitch.
export function classify(n: number): string {
  switch (n) {
    case 1:
      const a = "one";
    case 2:
      return "two or fell through";
    default:
      return "other";
  }
}
