import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { captureConversationVisitCandidates } from '../../aiFeatures/integration/captureConversationVisitCandidates';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { prepareConversationVisitTarget } from '../../aiFeatures/integration/conversationVisitTarget';
import { materializeConversationAnswer } from '../../ragConversation/materializeConversationAnswer';
import { bindArchivedVisitBookmark } from '../archivedVisitBookmarkIdentity';
import { createSavedVisitQuestionReferences } from '../savedVisitQuestionReferences';
import {
  buildVisitQuestionCandidates,
  readPriorAiResultsInPagesOfEight,
  seedPriorAiResultsForVisit,
  VISIT_CREATED_AT,
  VISIT_SESSION_ID,
} from '../testSupport/visitBackgroundEvidenceFixture';

jest.setTimeout(60_000);

test.each([
  ['apple-on-device', 'apple-foundation-model'],
  ['apple-pcc', 'apple-pcc-model'],
  ['openai-account', 'gpt-plan-synthetic'],
  ['openai-api', 'gpt-api-synthetic'],
  ['anthropic-api', 'claude-api-synthetic'],
  ['gemini-api', 'gemini-api-synthetic'],
] as const)(
  'behaves identically across model kind %s (%s) with 25 prior AI results',
  async (providerId, modelId) => {
    jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-10-07T04:00:00.000Z'));
    try {
      await withMigratedDatabase(async ({ database }) => {
        const signal = new AbortController().signal;
        const seeded = await seedPriorAiResultsForVisit(database, 25, 0);
        const registry = new LocalEvidenceReferenceRegistry();
        const { background, registerSource } =
          await readPriorAiResultsInPagesOfEight({
            database,
            storage: seeded.storage,
            data: seeded.data,
            registry,
            expectedCount: 25,
          });
        const target = await prepareConversationVisitTarget({
          data: seeded.data,
          registry,
          appointmentId: appointment.id,
          signal,
        });
        const captured = await captureConversationVisitCandidates({
          target: target!,
          candidates: buildVisitQuestionCandidates(
            seeded.citationItems,
            background,
            3,
          ),
          validate: async () => true,
          register: registerSource,
          registry,
          signal,
        });
        const turnId = `turn-${providerId}`;
        await seeded.storage.startRequest({
          id: turnId,
          sessionId: VISIT_SESSION_ID,
          sessionVersion: 0,
          question: '진료 질문을 준비해 주세요',
          createdAt: VISIT_CREATED_AT,
        });
        const materialized = materializeConversationAnswer(
          {
            question: '진료 질문을 준비해 주세요',
            answer: '진료 질문을 준비했어요.',
            providerId,
            modelId,
            sources: captured.sources,
            citations: [],
            visitQuestions: {
              appointmentId: appointment.id,
              source: captured.source,
              candidates: captured.candidates,
            },
          },
          {
            storage: seeded.storage,
            turnId,
            sessionId: VISIT_SESSION_ID,
            createdAt: VISIT_CREATED_AT,
            sessionVersion: 0,
          },
          VISIT_CREATED_AT,
          {},
          {},
        );
        await seeded.storage.append(materialized);
        const [presentation] = await seeded.storage.readSessionPresentationMany(
          VISIT_SESSION_ID,
          0,
          [turnId],
        );
        const bookmark =
          presentation && 'archivedVisitBookmark' in presentation
            ? presentation.archivedVisitBookmark
            : undefined;
        expect(bookmark).toBeTruthy();
        const refs = createSavedVisitQuestionReferences(
          database,
          async () => {},
          () => true,
        );
        const preview = await refs.readArchivedVisitBookmarkPreview({
          marker: bindArchivedVisitBookmark(bookmark!, 0),
          lease: { id: VISIT_SESSION_ID, version: 0 },
          current: () => true,
        });
        expect(preview?.questions).toHaveLength(3);
      });
    } finally {
      jest.restoreAllMocks();
    }
  },
);
