export function savedDocumentDetail() {
  const source = {
    id: 'document-saved',
    sourceKind: 'medical_document' as const,
    title: 'Synthetic saved source.pdf',
    ingestedAt: '2026-10-01T10:00:00.000Z',
    provenance: { origin: 'imported' as const, sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' as const },
  };
  const detail = {
    ...source,
    evidenceSpans: [
      {
        id: 'saved-span',
        sourceRecordId: source.id,
        text: 'Synthetic saved page text',
        pageNumber: 2,
        ingestedAt: source.ingestedAt,
        provenance: {
          origin: 'imported' as const,
          sourceRecordIds: [source.id],
        },
        reviewState: source.reviewState,
        locator: {
          kind: 'document_range' as const,
          pageNumber: 2,
          startOffset: 0,
          endOffset: 25,
        },
      },
    ],
  };
  return { source, detail };
}
