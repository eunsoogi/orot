import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { runRagConversationTurn } from '../service';

/** Use the real runner and stop only its post-dispatch check, leaving journal source checks intact. */
export function verifiedResumeJournalRunner(
  f: Awaited<ReturnType<typeof healthContextFixture>>,
  pauseAfterTerminal: () => Promise<void>,
) {
  const chunk = f.registry.toSearchChunk(f.item, '합성 측정 기록', {
    status: 'unreviewed',
  });
  return jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async (options, invocation) => {
    let observeFence = false;
    return runRagConversationTurn(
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
        workflow: {
          ...options.workflow,
          onModelStage(stage, event) {
            observeFence = event === 'started' && stage === 'evidence_check';
            options.workflow.onModelStage?.(stage, event);
          },
          async revalidateEvidence(references, signal) {
            // Only the workflow check after terminal delivery is gated.
            // The journal adapter's source guard still runs on its real path.
            if (observeFence) await pauseAfterTerminal();
            return options.workflow.revalidateEvidence(references, signal);
          },
        },
      },
      invocation,
    );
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
