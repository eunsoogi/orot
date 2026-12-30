import { sourcesOpen } from '../testSupport/sourcesOpen';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';
import { createRecordRepository } from '@orot/storage';
import { VisitQuestionCreateSchema } from '@orot/domain';
import { createRecursiveArtifactChain } from '../../../storage/testSupport/generatedArtifactChain';
import { fingerprint } from '../evidenceUtils';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { localData } from '../testSupport/featureServiceFixtures';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { trackVisitQuestionRemovals } from '../../../storage/visitQuestionRemovalLog';

const signal = () => new AbortController().signal;

test.each(['conversation', 'summary'] as const)(
  'shows a saved %s parent without reading it; opening revalidates it',
  async kind => {
    await withMigratedDatabase(async connection => {
      const { conversations, summaries } = await createRecursiveArtifactChain(
        connection.database,
      );
      const parent =
        kind === 'conversation'
          ? await conversations.read('parent-turn')
          : await summaries.read('child-summary');
      if (!parent) throw new Error('Missing parent');
      const id = kind === 'conversation' ? 'parent-turn' : 'child-summary';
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
          generatedArtifactSources: [
            {
              kind:
                kind === 'conversation'
                  ? 'generated_conversation'
                  : 'generated_summary',
              type:
                kind === 'conversation'
                  ? 'conversation_turn'
                  : 'disease_possibilities',
              id,
              revision: fingerprint(parent),
            },
          ],
        }),
      );
      const registry = new LocalEvidenceReferenceRegistry();
      const data = Object.assign(localData([]).data, {
        conversationArtifactDiscovery: async (
          r: LocalEvidenceReferenceRegistry,
        ) =>
          createConversationArtifactDiscovery({
            database: connection.database,
            storage: conversations,
            data,
            registry: r,
          }),
        summaryArtifactDiscovery: async (r: LocalEvidenceReferenceRegistry) =>
          createSummaryArtifactDiscovery({
            database: connection.database,
            storage: summaries,
            data,
            registry: r,
          }),
      });
      const load = () =>
        loadSavedVisitQuestionState({
          appointmentId: 'appointment',
          records,
          sourceReader: data.repository,
          registry,
          data,
        });
      const restored = await load();
      expect(restored.status).toBe('ready');
      if (restored.status !== 'ready')
        throw new Error('Missing saved question');
      const link = restored.questions[0]!.generatedArtifactContext![0]!;
      expect(link.sourceId).not.toBe(id);
      expect((await registry.readSource(link, signal())).status).toBe(
        'available',
      );
      expect(await sourcesOpen(registry, [link], signal())).toBe(true);
      const savedQuestion = await records.get('visit_question', 'question');
      if (!savedQuestion) throw new Error('Missing saved question');
      // A changed saved identity still shows; only its link is unusable.
      const changedLink = async (
        sources: NonNullable<typeof savedQuestion.generatedArtifactSources>,
      ) => {
        await records.put('visit_question', {
          ...savedQuestion,
          generatedArtifactSources: sources,
        });
        const shown = await load();
        expect(shown.status).toBe('ready');
        const [item] = shown.questions[0]!.generatedArtifactContext!;
        expect((await registry.readSource(item!, signal())).status).toBe(
          'changed',
        );
        await records.put('visit_question', savedQuestion);
      };
      const [saved] = savedQuestion.generatedArtifactSources!;
      await changedLink([{ ...saved!, revision: 'stale' }]);
      if (kind === 'summary')
        await changedLink([{ ...saved!, type: 'symptom_summary' as const }]);
      if (kind === 'conversation') {
        // Hiding the origin conversation leaves the list and closes its link.
        const hide = (hidden: number) =>
          connection.database.execute(
            'UPDATE conversation_artifact_sessions SET hidden = ? WHERE id = ?',
            [hidden, 'parent-session'],
          );
        await hide(1);
        expect(await load()).toMatchObject({
          status: 'ready',
          questions: [{ questionText: '이전 결과를 확인할까요?' }],
        });
        expect(await sourcesOpen(registry, [link], signal())).toBe(false);
        await hide(0);
        expect(await sourcesOpen(registry, [link], signal())).toBe(true);
      }
      // The parent is deleted, and the deletion announced, during the read.
      const untrack = await trackVisitQuestionRemovals(connection.database);
      const listQuestions = records.list.bind(records);
      const race = jest
        .spyOn(records, 'list')
        .mockImplementation(async recordKind => {
          const rows = await listQuestions(recordKind);
          if (recordKind === 'visit_question') {
            await conversations.deleteSession('parent-session');
            notifyLocalSourceDeleted();
          }
          return rows;
        });
      await load();
      race.mockRestore();
      untrack();
      expect(await sourcesOpen(registry, [link], signal())).toBe(false);
      const after = await load();
      expect(after).toMatchObject({
        status: 'ready',
        questions: [{ questionText: '이전 결과를 확인할까요?' }],
      });
    });
  },
);
