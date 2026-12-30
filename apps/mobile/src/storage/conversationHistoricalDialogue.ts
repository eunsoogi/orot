/** Copied dialogue is not evidence. Keep only its already-committed owner
 * identity so edits and removals still invalidate the derived turn. */
export function validHistoricalDialogueParents(
  value: unknown,
  artifactId: unknown,
): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || !value.length) return false;
  const seen = new Set<string>();
  for (const parent of value) {
    if (
      !parent ||
      typeof parent !== 'object' ||
      Object.keys(parent).length !== 2 ||
      typeof parent.id !== 'string' ||
      !parent.id ||
      parent.id.length > 200 ||
      parent.id === artifactId ||
      seen.has(parent.id) ||
      typeof parent.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(parent.createdAt)) ||
      new Date(parent.createdAt).toISOString() !== parent.createdAt
    )
      return false;
    seen.add(parent.id);
  }
  return true;
}
