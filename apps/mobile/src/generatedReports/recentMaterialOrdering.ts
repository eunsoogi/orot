/** SQLite BINARY order is UTF-8 code point order for these stored identifiers. */
export function compareBinary(left: string, right: string): number {
  if (left === right) return 0;
  const other = right[Symbol.iterator]();
  for (const unit of left) {
    const next = other.next();
    if (next.done) return 1;
    const difference = unit.codePointAt(0)! - next.value.codePointAt(0)!;
    if (difference) return difference;
  }
  return -1;
}
