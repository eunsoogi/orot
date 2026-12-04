const owners = new WeakMap<readonly unknown[], () => boolean>();
export function bindSavedMemoryDatabase(
  rows: readonly unknown[],
  current: () => boolean,
) {
  owners.set(rows, current);
}
export function savedMemoryDatabaseOwner(rows: readonly unknown[]) {
  return owners.get(rows);
}
