/** Lazily open the protected local database used by the Daily Report. */
export async function openDailyReportDatabase(
  captureOwner?: (current: () => boolean) => void,
) {
  const owner = await openDailyReportPresentationOwner();
  captureOwner?.(owner.current);
  return owner.database;
}

/** Bind a Daily operation to the exact encrypted connection without reopening it. */
export async function openDailyReportPresentationOwner() {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  return {
    database,
    current: () => isCurrentLocalAgentMemoryDatabase(database),
  };
}
