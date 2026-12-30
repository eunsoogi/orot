import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { runRagConversationTurn } from '../service';

/** The real runner over one cited record. */
export function verifiedResumeJournalRunner(
  f: Awaited<ReturnType<typeof healthContextFixture>>,
  /** The first answer is complete, but its request has not finished yet. */
  afterFirstTurn: () => Promise<void> = async () => {},
) {
  let first = true;
  const chunk = f.registry.toSearchChunk(f.item, '합성 측정 기록', {
    status: 'unreviewed',
  });
  return jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async (options, invocation) => {
    const outcome = await runRagConversationTurn(
      {
        ...options,
        loadCurrentEvidence: async () => ({
          batch: {
            items: [f.item],
            coverage: [
              {
                sourceKind: 'personal_record',
                searchedSourceIds: [f.item.sourceId],
                returnedCount: 1,
                resultLimit: 1,
                gaps: [],
                truncated: false,
              },
            ],
            conflicts: [],
          },
          chunks: [chunk],
        }),
        rag: {
          search: async () => [
            { chunk, score: 1, lexicalRank: 1, vectorRank: null },
          ],
        },
      },
      invocation,
    );
    if (first) {
      first = false;
      await afterFirstTurn();
    }
    return outcome;
  });
}

/** Checkpoints and operation writes share one serialized file-backed owner. */
export function openVerifiedResumeJournalFixture(path: string) {
  return healthContextFixture(
    undefined,
    path,
    undefined,
    0,
    undefined,
    openSqliteTestDatabase,
  );
}
