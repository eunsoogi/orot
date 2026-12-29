import {
  createVisitTestRegistry,
  makeVisitCandidate,
  setupVisitConversationFixture,
  visitTurnCreatedAt,
} from '../testSupport/visitConversationParityFixture';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { visitAppointmentRevision } from '../../../agent/visitQuestions/visitAppointmentRevision';
import { saveReviewedVisitQuestions } from '../../../agent/visitQuestions/persistence';
import type { VisitQuestionEvidenceItem } from '../../../agent/visitQuestions/taskContract';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { restoreConversationArtifact } from '../restoreConversationArtifact';

const selectableModels = [
  {
    label: 'on-device',
    providerId: 'apple',
    modelId: 'apple-on-device',
    remote: false,
  },
  {
    label: 'private-cloud-compute',
    providerId: 'apple',
    modelId: 'apple-pcc',
    remote: true,
  },
  {
    label: 'account-plan',
    providerId: 'openai-account',
    modelId: 'plan-model',
    remote: true,
  },
  {
    label: 'api-key',
    providerId: 'openai-api',
    modelId: 'api-model',
    remote: true,
  },
] as const;

async function runVisitTurnCase(
  fx: Awaited<ReturnType<typeof setupVisitConversationFixture>>,
  input: {
    turnId: string;
    directOverview: boolean;
    candidates: readonly ReturnType<typeof makeVisitCandidate>[];
    model?: (typeof selectableModels)[number];
  },
) {
  const { registry, register } = createVisitTestRegistry(fx.data);
  const genSpy = jest
    .spyOn(defaultVisitQuestionRouteOperations, 'generate')
    .mockResolvedValue({
      status: 'ready',
      questions: [...input.candidates],
      caveats: [],
      validateSource: async ref => fx.validate(ref),
    });
  const apptSpy = jest
    .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
    .mockResolvedValue(appointment);
  const m = input.model ?? selectableModels[0];
  try {
    const turn = createConversationVisitTurn({
      loadLocalData: async () => fx.data,
      registry,
      loadSaved: async () => ({
        status: 'ready',
        appointmentId: appointment.id,
        questions: [],
        caveats: [],
        restorationNotice: '',
      }),
      registerSource: register,
    });
    const outcome = await turn({
      question: '진료 질문을 준비해 주세요',
      context: {
        intent: 'visit-questions',
        appointmentId: appointment.id,
        entryKey: input.turnId,
        ...(input.directOverview ? { directOverviewVisitRequest: true } : {}),
      },
      signal: new AbortController().signal,
      observer: {
        onRetentionCandidate: async (retained, signal) => {
          await fx.storage.append(
            {
              id: input.turnId,
              sessionId: 'session-visit',
              createdAt: visitTurnCreatedAt,
              status: 'complete',
              ...retained,
            },
            signal,
          );
        },
      },
      resolveSelectedAi: async () =>
        ({
          status: 'ready',
          provider: { id: m.providerId },
          modelId: m.modelId,
          option: { id: m.modelId },
          selection: { providerId: m.providerId, modelId: m.modelId },
          recipient: m.remote ? 'remote' : 'on-device',
          remoteProcessing: m.remote,
        }) as never,
      confirmConsent: async () => true,
    });
    const restored = await restoreConversationArtifact({
      id: input.turnId,
      storage: fx.storage,
      registry: new LocalEvidenceReferenceRegistry(),
      data: fx.data,
      signal: new AbortController().signal,
    });
    return { outcome, restored };
  } finally {
    genSpy.mockRestore();
    apptSpy.mockRestore();
  }
}

describe('Visit Questions meal and sent-photo parity across Overview, Conversation, and Standalone', () => {
  let dateSpy: jest.SpyInstance | undefined;
  beforeEach(() => {
    dateSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  });
  afterEach(() => {
    dateSpy?.mockRestore();
  });

  test.each([1, 2, 3] as const)(
    'shows, retains, restores, and saves Visit Questions citing %i meal(s) and a sent photo on all three screens',
    async mealCount => {
      const fx = await setupVisitConversationFixture(mealCount);
      try {
        expect(fx.mealItems).toHaveLength(mealCount);
        const cases: readonly [
          string,
          'meal' | 'photo',
          VisitQuestionEvidenceItem[],
        ][] = [
          ['meal', 'meal', fx.mealItems.slice(0, mealCount)],
          ['photo', 'photo', [fx.photoItem]],
        ];
        for (const [label, kind, citedList] of cases) {
          const candidate = makeVisitCandidate(
            `q-${label}-${mealCount}`,
            citedList,
            kind,
          );
          for (const directOverview of [true, false]) {
            const { outcome, restored } = await runVisitTurnCase(fx, {
              turnId: `turn-${label}-${mealCount}-${directOverview ? 'overview' : 'conv'}`,
              directOverview,
              candidates: [candidate],
            });
            expect(outcome).toMatchObject({ status: 'answer' });
            if (outcome.status === 'answer') {
              expect(outcome.visitQuestions?.review.items).toHaveLength(1);
              expect(
                outcome.visitQuestions?.review.items[0]!.question.citations,
              ).toHaveLength(citedList.length);
            }
            expect(restored?.visitQuestions?.candidates).toHaveLength(1);
          }
          const saved = await saveReviewedVisitQuestions({
            appointmentId: appointment.id,
            expectedAppointmentRevision: visitAppointmentRevision(appointment),
            repository: fx.records,
            questions: [candidate],
            expectedSavedQuestions: [],
            evidence: {
              batch: { items: fx.items, coverage: [], conflicts: [] },
              metadataByCitation: fx.metadata,
              memoryStatus: 'not_searched',
            },
            revalidateEvidence: async () => true,
            now,
          });
          expect(saved.refused).toEqual([]);
          expect(saved.questions).toHaveLength(1);
          expect(saved.questions[0]!.conversationSources).toHaveLength(
            citedList.length,
          );
          await fx.records.delete('visit_question', saved.questions[0]!.id);
        }
      } finally {
        fx.f.close();
      }
    },
  );

  test.each(selectableModels)(
    'behaves identically for $label model without reading processing location',
    async model => {
      const fx = await setupVisitConversationFixture(1);
      try {
        const candidates = [
          makeVisitCandidate('q-meal', [fx.mealItems[0]!], 'meal'),
          makeVisitCandidate('q-photo', [fx.photoItem], 'photo'),
        ];
        const { outcome, restored } = await runVisitTurnCase(fx, {
          turnId: `turn-${model.modelId}`,
          directOverview: true,
          candidates,
          model,
        });
        expect(outcome).toMatchObject({ status: 'answer' });
        if (outcome.status === 'answer')
          expect(outcome.visitQuestions?.review.items).toHaveLength(2);
        expect(restored?.visitQuestions?.candidates).toHaveLength(2);
      } finally {
        fx.f.close();
      }
    },
  );
});
