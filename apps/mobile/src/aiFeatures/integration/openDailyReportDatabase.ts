/** Lazily open the protected local database used by the Daily Report. */
export async function openDailyReportDatabase() {
  const { openLocalAgentMemoryDatabase } =
    await import('../../storage/secureDatabase');
  return openLocalAgentMemoryDatabase();
}

/** Bind an Overview result to the exact encrypted connection without reopening it. */
export async function openDailyReportPresentationOwner() {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('../../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  return {
    database,
    current: () => isCurrentLocalAgentMemoryDatabase(database),
  };
}
