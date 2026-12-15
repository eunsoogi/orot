import { now, type openFixture } from './overviewPossibilityFixture';
import { fingerprint } from '../../../aiFeatures/integration/evidenceUtils';
import type { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { savedHealthPattern } from '../../../storage/testSupport/savedHealthPatternFixture';

/** A prior synthetic Pattern with a committed citation, never a Disease substitute. */
export function linkedCatalogPatternFixture(
  record: Awaited<ReturnType<typeof healthContextFixture>>['inside'],
) {
  const revision = fingerprint(record);
  const reference = {
    sourceKind: 'personal_record' as const,
    sourceId: record.id,
    evidenceId: record.id,
    sourceRevision: revision,
    evidenceRevision: revision,
    reviewState: 'unreviewed' as const,
    locator: null,
    effectiveTime: null,
  };
  return {
    healthPattern: savedHealthPattern,
    sources: [
      {
        reference,
        records: [
          { kind: 'health_observation' as const, id: record.id, revision },
        ],
      },
    ],
    citations: [reference],
  };
}

/** Save actual protected parents through the existing synthetic store. */
export async function seedLinkedCatalogParents(
  storage: Awaited<ReturnType<typeof openFixture>>['storage'],
  record: Awaited<ReturnType<typeof healthContextFixture>>['inside'],
  { id, catalog, pattern }: { id: string; catalog: boolean; pattern: boolean },
) {
  for (const catalogId of catalog ? [id, 'unrelated-catalog-report'] : [id]) {
    const question = 'Synthetic preceding question';
    if (catalog)
      await storage.startRequest({
        id: catalogId,
        sessionId: 'selected',
        sessionVersion: 0,
        question,
        createdAt: now,
      });
    await storage.append({
      id: catalogId,
      sessionId: 'selected',
      createdAt: now,
      providerId: 'sample',
      modelId: 'sample',
      status: 'complete',
      ...(catalog && !pattern && { entryIntent: 'possibilities' as const }),
      question,
      answer: 'Synthetic preceding answer',
      citations: [],
      sources: [],
      ...(pattern && linkedCatalogPatternFixture(record)),
    });
  }
}
