import {
  createVisitTestRegistry,
  makeVisitCandidate,
  setupVisitConversationFixture,
  visitTurnCreatedAt,
} from '../testSupport/visitConversationParityFixture';
import {
  emptySavedVisitQuestions,
  runRetainedVisitPeriodTurn,
  syntheticVisitSelection,
} from '../testSupport/visitConversationPeriodTurnFixture';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

describe('Visit conversation tool-event E2E and meal with health period', () => {
  let dateSpy: jest.SpyInstance | undefined;
  beforeEach(() => {
    dateSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  });
  afterEach(() => {
    dateSpy?.mockRestore();
  });

  test.each(['meal', 'photo'] as const)(
    'session retention stores local-conversation-period %s tool event with zero session.error and visible Overview candidates',
    async kind => {
      const run = await runRetainedVisitPeriodTurn('overview', kind, 'e2e');
      try {
        expect(run.session.error).toBeFalsy();
        const assistant = run.session.messages.find(m => m.visitQuestions);
        expect(assistant?.visitQuestions?.review.items).toHaveLength(1);
        const events = await run.fx.f.archive.execute(
          'SELECT COUNT(*) AS count FROM conversation_tool_events',
        );
        expect(Number(events.rows[0]?.count)).toBeGreaterThanOrEqual(1);
      } finally {
        run.cleanup();
      }
    },
  );

  test('meal combined with a health_context_period retains and validates cleanly', async () => {
    const fx = await setupVisitConversationFixture(1, 'meal-period-session');
    try {
      await fx.records.put(
        'health_observation',
        healthObservation(
          'obs-sleep-1',
          'sleep_duration',
          '2026-10-02T00:00:00Z',
        ),
      );
      const read = createHealthContextReader(fx.f.archive);
      const window = {
        fromInclusive: '2026-10-01T00:00:00Z',
        toExclusive: '2026-10-05T00:00:00Z',
        timeZone: 'UTC',
      };
      const report = await read(window, ['sleep']);
      const data = { ...fx.data, readHealthContext: read };
      const { registry, register } = createVisitTestRegistry(data);
      const periodItem = registerHealthContextEvidence({
        registry,
        read,
        report,
        scope: {
          kind: 'health_context_period',
          version: 1,
          topic: 'sleep',
          window,
        },
      });
      const candidate = makeVisitCandidate(
        'q-meal-period',
        [fx.mealItems[0]!, periodItem],
        'meal',
      );
      const genSpy = jest
        .spyOn(defaultVisitQuestionRouteOperations, 'generate')
        .mockResolvedValue({
          status: 'ready',
          questions: [candidate],
          caveats: [],
          validateSource: async ref =>
            ref.sourceId.startsWith('meal_record:') ? fx.validate(ref) : true,
        });
      const apptSpy = jest
        .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
        .mockResolvedValue(appointment);
      try {
        const turn = createConversationVisitTurn({
          loadLocalData: async () => data,
          registry,
          loadSaved: emptySavedVisitQuestions,
          registerSource: register,
        });
        const outcome = await turn({
          question: '진료 질문을 준비해 주세요',
          context: {
            intent: 'visit-questions',
            appointmentId: appointment.id,
            entryKey: 'meal-period',
            directOverviewVisitRequest: true,
          },
          signal: new AbortController().signal,
          observer: {
            onRetentionCandidate: async (retained, signal) => {
              await fx.storage.append(
                {
                  id: 'turn-meal-period',
                  sessionId: 'meal-period-session',
                  createdAt: visitTurnCreatedAt,
                  status: 'complete',
                  ...retained,
                },
                signal,
              );
            },
          },
          resolveSelectedAi: syntheticVisitSelection,
          confirmConsent: async () => true,
        });
        expect(outcome).toMatchObject({ status: 'answer' });
        expect(await fx.storage.read('turn-meal-period')).not.toBeNull();
      } finally {
        genSpy.mockRestore();
        apptSpy.mockRestore();
      }
    } finally {
      fx.f.close();
    }
  });
});
