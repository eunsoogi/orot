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
import { visitConversationToolId } from '../../../agent/visitQuestions/conversationEvidenceTool';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { conversationIntentRequests } from '../conversationIntent';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { startExplicitVisitPreparation } from '../../../ragConversation/conversationVisitDispatch';
import { setConversationEntryForSession } from '../../../ragConversation/useConversationEntryIntent';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

const syntheticSelection = async () =>
  ({
    status: 'ready',
    provider: { id: 'synthetic' },
    modelId: 'synthetic-model',
    option: { id: 'synthetic-model' },
    selection: { providerId: 'synthetic', modelId: 'synthetic-model' },
    recipient: 'on-device',
    remoteProcessing: false,
  }) as never;

const emptySaved = async () => ({
  status: 'ready' as const,
  appointmentId: appointment.id,
  questions: [],
  caveats: [],
  restorationNotice: '',
});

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
      const fx = await setupVisitConversationFixture(1, 'e2e-session');
      const { registry, register } = createVisitTestRegistry(fx.data);
      const cited = kind === 'meal' ? fx.mealItems[0]! : fx.photoItem;
      const candidate = makeVisitCandidate(`q-e2e-${kind}`, [cited], kind);
      const genSpy = jest
        .spyOn(defaultVisitQuestionRouteOperations, 'generate')
        .mockImplementation(async input => {
          const alias = input.registerToolSource!(cited, async () => true);
          input.observer?.onToolEvent?.({
            version: 1,
            operationRunId: `run-${kind}`,
            callId: `call-${kind}`,
            toolName: visitConversationToolId,
            order: 1,
            status: 'completed',
            inputSummary: { sourceKind: 'personal_record' },
            sources: [
              {
                sourceKind: alias.sourceKind,
                sourceId: alias.sourceId,
                sourceRevision: alias.sourceRevision,
                evidenceId: alias.evidenceId,
                evidenceRevision: alias.evidenceRevision,
              },
            ],
          });
          return {
            status: 'ready',
            questions: [candidate],
            caveats: [],
            validateSource: async ref => fx.validate(ref),
          };
        });
      const apptSpy = jest
        .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
        .mockResolvedValue(appointment);
      let ids = 0;
      const store = createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => fx.storage,
          createId: () => `e2e-turn-${++ids}`,
          now: () => visitTurnCreatedAt,
          captureToolSources: async (event, sessionId) =>
            captureConversationToolSources(
              event,
              registry,
              fx.storage,
              sessionId,
            ),
        }),
      });
      try {
        const turn = createConversationVisitTurn({
          loadLocalData: async () => fx.data,
          registry,
          loadSaved: emptySaved,
          registerSource: register,
        });
        const sessionId = store.getSnapshot().activeId!;
        setConversationEntryForSession(store, sessionId, {
          intent: 'visit-questions',
          entryKey: `overview-${kind}`,
          appointmentId: appointment.id,
          directOverviewVisitRequest: true,
        });
        store.prepareEntry(
          sessionId,
          conversationIntentRequests['visit-questions'],
        );
        await startExplicitVisitPreparation(
          store,
          sessionId,
          (q, _h, signal, observer, context) =>
            turn({
              question: q,
              context,
              signal: signal!,
              observer,
              resolveSelectedAi: syntheticSelection,
              confirmConsent: async () => true,
            }),
          true,
        );
        const session = store
          .getSnapshot()
          .sessions.find(s => s.id === sessionId)!;
        expect(session.error).toBeFalsy();
        const assistant = session.messages.find(m => m.visitQuestions);
        expect(assistant?.visitQuestions?.review.items).toHaveLength(1);
        const events = await fx.f.archive.execute(
          'SELECT COUNT(*) AS count FROM conversation_tool_events',
        );
        expect(Number(events.rows[0]?.count)).toBeGreaterThanOrEqual(1);
      } finally {
        store.dispose();
        genSpy.mockRestore();
        apptSpy.mockRestore();
        fx.f.close();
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
          loadSaved: emptySaved,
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
          resolveSelectedAi: syntheticSelection,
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
