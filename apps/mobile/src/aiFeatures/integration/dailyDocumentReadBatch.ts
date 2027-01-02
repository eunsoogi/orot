import type { EvidenceBatch, EvidenceSearchRequest } from '@orot/agent-runtime';
export function dailyDocumentReadBatch(
  request: EvidenceSearchRequest,
  items: EvidenceBatch['items'],
  gaps: readonly string[] = [],
  conflicts: readonly string[] = [],
): EvidenceBatch {
  return {
    items,
    conflicts,
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: [...new Set(items.map(item => item.sourceId))],
        gaps,
        truncated: false,
        resultLimit: request.resultLimit,
        returnedCount: items.length,
      },
    ],
  };
}
