export function treatmentHistoryReference(id: string, revision: string) {
  return {
    sourceKind: 'personal_record' as const,
    sourceId: id,
    sourceRevision: revision,
    evidenceId: id,
    evidenceRevision: revision,
    locator: {},
    effectiveTime: null,
    reviewState: 'unknown' as const,
  };
}
