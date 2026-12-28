import {
  createVisitTestRegistry,
  makeVisitCandidate,
  setupVisitConversationFixture,
  visitTurnCreatedAt,
} from './visitConversationParityFixture';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { visitConversationToolId } from '../../../agent/visitQuestions/conversationEvidenceTool';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { conversationIntentRequests } from '../conversationIntent';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { startExplicitVisitPreparation } from '../../../ragConversation/conversationVisitDispatch';
import { setConversationEntryForSession } from '../../../ragConversation/useConversationEntryIntent';

export const syntheticVisitSelection = async () =>
  ({
    status: 'ready',
    provider: { id: 'synthetic' },
    modelId: 'synthetic-model',
    option: { id: 'synthetic-model' },
    selection: { providerId: 'synthetic', modelId: 'synthetic-model' },
    recipient: 'on-device',
    remoteProcessing: false,
  }) as never;

export const emptySavedVisitQuestions = async () => ({
  status: 'ready' as const,
  appointmentId: appointment.id,
  questions: [],
  caveats: [],
  restorationNotice: '',
});

/** Run one retained Visit Questions turn that emits a `local-conversation-period` meal or photo tool event. */
export async function runRetainedVisitPeriodTurn(
  surface: 'overview' | 'conversation',
  kind: 'meal' | 'photo',
  prefix: string,
) {
  const fx = await setupVisitConversationFixture(
    1,
    `${prefix}-${surface}-${kind}`,
  );
  const { registry, register } = createVisitTestRegistry(fx.data);
  const cited = kind === 'meal' ? fx.mealItems[0]! : fx.photoItem;
  const candidate = makeVisitCandidate(
    `q-${prefix}-${surface}-${kind}`,
    [cited],
    kind,
  );
  const genSpy = jest
    .spyOn(defaultVisitQuestionRouteOperations, 'generate')
    .mockImplementation(async input => {
      const alias = input.registerToolSource!(cited, async () => true);
      input.observer?.onToolEvent?.({
        version: 1,
        operationRunId: `run-${surface}-${kind}`,
        callId: `call-${surface}-${kind}`,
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
      createId: () => `${prefix}-turn-${++ids}`,
      now: () => visitTurnCreatedAt,
      captureToolSources: async (event, sessionId) =>
        captureConversationToolSources(event, registry, fx.storage, sessionId),
    }),
  });
  try {
    const turn = createConversationVisitTurn({
      loadLocalData: async () => fx.data,
      registry,
      loadSaved: emptySavedVisitQuestions,
      registerSource: register,
    });
    const sessionId = store.getSnapshot().activeId!;
    setConversationEntryForSession(store, sessionId, {
      intent: 'visit-questions',
      entryKey: `${surface}-${kind}`,
      appointmentId: appointment.id,
      ...(surface === 'overview' ? { directOverviewVisitRequest: true } : {}),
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
          resolveSelectedAi: syntheticVisitSelection,
          confirmConsent: async () => true,
        }),
      true,
    );
    const session = store.getSnapshot().sessions.find(s => s.id === sessionId)!;
    return {
      fx,
      cited,
      session,
      cleanup: () => {
        store.dispose();
        genSpy.mockRestore();
        apptSpy.mockRestore();
        fx.f.close();
      },
    };
  } catch (error) {
    store.dispose();
    genSpy.mockRestore();
    apptSpy.mockRestore();
    fx.f.close();
    throw error;
  }
}
