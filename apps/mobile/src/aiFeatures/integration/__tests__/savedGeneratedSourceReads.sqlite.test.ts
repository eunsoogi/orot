import { installNativeModule } from '../../../../test-support/installNativeModule';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { VisitQuestionCreateSchema } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createRecursiveArtifactChain } from '../../../storage/testSupport/generatedArtifactChain';
import { fingerprint } from '../evidenceUtils';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { localData } from '../testSupport/featureServiceFixtures';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';

/** Showing a saved question reads no previous AI source; opening the link
 * reads and checks it then. */
const sha256 = (text: string): string =>
  require('node:crypto').createHash('sha256').update(text).digest('hex');

test.each([
  ['conversation', 'parent-turn', false],
  ['summary', 'child-summary', false],
  ['conversation', 'parent-turn', true],
  ['summary', 'child-summary', true],
] as const)(
  'a saved question citing a previous %s (%s) is shown without reading it, generation metadata: %s',
  async (kind, id, withGeneration) => {
    const connection = openSqliteTestDatabase(':memory:');
    const restoreFingerprint = installNativeModule('OrotConsentFingerprint', {
      sha256: async (text: string) => sha256(text),
    });
    try {
      await prepareBorrowedDatabase(connection.database);
      const { conversations, summaries } = await createRecursiveArtifactChain(
        connection.database,
      );
      const parent =
        kind === 'conversation'
          ? await conversations.read(id)
          : await summaries.read(id);
      if (!parent) throw new Error('Missing synthetic parent');
      const records = createRecordRepository(connection.database);
      await records.put(
        'visit_question',
        VisitQuestionCreateSchema.parse({
          id: 'question',
          effectiveAt: '2026-11-01T00:00:00.000Z',
          recordedAt: '2026-10-07T00:00:00.000Z',
          ingestedAt: '2026-10-07T00:00:00.000Z',
          provenance: { origin: 'derived', sourceRecordIds: ['appointment'] },
          reviewState: {
            status: 'reviewed',
            reviewerId: 'local-user',
            reviewedAt: '2026-10-07T00:00:00.000Z',
          },
          questionText: '이전 결과를 확인할까요?',
          rationale: '이전 AI 결과를 확인해요.',
          priority: 'routine',
          evidenceSpanIds: [],
          appointmentId: 'appointment',
          position: 1,
          ...(withGeneration
            ? {
                generation: {
                  version: 1,
                  caveats: [],
                  sources: [
                    {
                      sourceKind: 'generated_artifact',
                      sourceId: id,
                      evidenceId: id,
                      sourceDigest: sha256(fingerprint(parent)),
                      evidenceDigest: sha256(fingerprint(parent)),
                    },
                  ],
                },
              }
            : {}),
          generatedArtifactSources: [
            kind === 'conversation'
              ? {
                  kind: 'generated_conversation',
                  type: 'conversation_turn',
                  id,
                  revision: fingerprint(parent),
                }
              : {
                  kind: 'generated_summary',
                  type: 'disease_possibilities',
                  id,
                  revision: fingerprint(parent),
                },
          ],
        }),
      );
      const reads: string[] = [];
      const counted = <
        T extends { read: (key: string, ...rest: never[]) => unknown },
      >(
        discovery: T,
      ): T => ({
        ...discovery,
        read: (key: string, ...rest: never[]) => {
          reads.push(key);
          return discovery.read(key, ...rest);
        },
      });
      const data = Object.assign(localData([]).data, {
        conversationArtifactDiscovery: async (
          registry: LocalEvidenceReferenceRegistry,
        ) =>
          counted(
            createConversationArtifactDiscovery({
              database: connection.database,
              storage: conversations,
              data,
              registry,
            }),
          ),
        summaryArtifactDiscovery: async (
          registry: LocalEvidenceReferenceRegistry,
        ) =>
          counted(
            createSummaryArtifactDiscovery({
              database: connection.database,
              storage: summaries,
              data,
              registry,
            }),
          ),
      });
      const result = await loadSavedVisitQuestionState({
        appointmentId: 'appointment',
        records,
        sourceReader: data.repository,
        registry: new LocalEvidenceReferenceRegistry(),
        data,
      });
      expect(result.status).toBe('ready');
      expect(result.questions).toHaveLength(1);
      expect(reads).toEqual([]);
    } finally {
      restoreFingerprint();
      connection.close();
    }
  },
);
