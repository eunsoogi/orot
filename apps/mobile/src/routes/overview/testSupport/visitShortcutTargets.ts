/** Give each Overview render its own appointment and start-time route targets. */
export function createVisitShortcutTargets() {
  return {
    overviewPreparationTargets: new Map<string, string>(),
    visitDayExpectedStarts: new Map<string, number>(),
  };
}
