import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import { act, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { installReceiptFixturePlatform } from '../../aiFeatures/integration/testSupport/conversationReceiptFixturePlatform';
import {
  apple,
  localData,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { t } from '../../i18n';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { departingApp } from '../../ragConversation/testSupport/departingApp';
import { settle } from '../../ragConversation/testSupport/leaveWhileRemembering';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  interruptSavedWrite,
  type SaveMoment,
} from '../../storage/testSupport/savedWriteMoment';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  healthSummarySectionCases,
  healthSummarySectionModel,
  seedHealthSummarySections,
  submitHealthSummaryMemoryMessage,
} from '../testSupport/healthSummarySectionRequests';
import { healthSummarySectionSelectedModel } from '../testSupport/healthSummarySectionSelectedModel';
import { mountHealthSummaryConversation } from '../testSupport/mountHealthSummaryConversation';

jest.mock('../openSavedGeneratedReportReferences');

const fixture = healthSummarySectionCases[0];
const bounded = { timeout: 5000 };

afterEach(() => jest.restoreAllMocks());

/** The two requests of one save, before anything is written. */
const modelSteps = {
  'the model reads the request': 'classify-memory-request',
  'the model picks a part': 'remember-health-summary-section',
} as const;
type ModelStep = keyof typeof modelSteps;

async function runSectionSaveMoment(
  where: 'on-device' | 'cloud',
  moment: SaveMoment | ModelStep,
  change: 'leave' | 'lock' | 'stop' | 'expire' | 'another conversation',
) {
  const step = moment in modelSteps && modelSteps[moment as ModelStep];
  const os = departingApp(phase => {
    AppState.currentState = phase;
  });
  const f = await setup();
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  const restore = installReceiptFixturePlatform(() => {});
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(conversationExecutionNative).mockReturnValue(os.execution);
  let hit = 0;
  let awayCommits = 0;
  let stop = () => {};
  let refuseTime = false;
  const begin = os.execution.begin.bind(os.execution);
  os.execution.begin = async id => (refuseTime ? false : begin(id));
  interruptSavedWrite(f.db, {
    statement: /INSERT INTO saved_health_summary_sections/,
    moment: step ? 'in-write' : (moment as SaveMoment),
    armed: () => !step,
    interrupt() {
      hit += 1;
      if (change === 'stop') return stop();
      refuseTime = change === 'expire';
      // The person returns once the save really waits for them.
      os.held().then(() => {
        returned = true;
        os.comeBack();
      });
      if (change === 'lock') os.lock();
      else os.leave();
    },
    onCommit() {
      if (os.execution.currentPhase?.() !== 'active') awayCommits += 1;
    },
  });
  let returned = false;
  let goBack: (() => void) | undefined;
  let view:
    Awaited<ReturnType<typeof mountHealthSummaryConversation>> | undefined;
  const answer = healthSummarySectionModel(
    fixture,
    () => {},
    Promise.resolve(),
  );
  try {
    const { model, selectedAi, consent } = healthSummarySectionSelectedModel(
      {
        ...apple,
        provider: {
          ...apple.provider,
          async generate(request) {
            if (step && !hit && request.tools?.[0]?.name === step) {
              hit += 1;
              if (change === 'leave') {
                goBack = os.comeBack;
                os.leave();
              } else {
                const asked = view!.store.getSnapshot().activeId;
                goBack = () => view!.store.select(asked);
                view!.store.create();
              }
            }
            return answer(request);
          },
          capabilities: { ...apple.provider.capabilities, toolCalling: true },
        },
      },
      where,
    );
    const storage = createConversationArtifactStorage(f.db, h => h === f.db);
    const session = await storage.continuousSession(
      model,
      'fixture-active',
      date,
      new AbortController().signal,
    );
    await seedHealthSummarySections(f, session.id);
    const loadData = async () => ({
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    });
    const integration = createConversationSummaryIntegration({
      selectedAi,
      consent,
      loadData,
      sendRagMessage: jest.fn(),
      loadSavedVisitQuestions: jest.fn(),
      dependencies: {},
      registry: new LocalEvidenceReferenceRegistry(),
    });
    const send = jest.fn(integration.sendRagMessage);
    view = await mountHealthSummaryConversation(
      integration.conversationSessionOptions(),
      send,
    );
    const currentSession = () =>
      view!.store
        .getSnapshot()
        .sessions.find(s => s.id === view!.store.getSnapshot().activeId)!;
    stop = () => view!.store.cancel(view!.store.getSnapshot().activeId);
    const beforeMessages = currentSession().messages.map(m => m.content);
    await submitHealthSummaryMemoryMessage(fixture.question);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1), bounded);
    if (step) {
      await waitFor(() => expect(goBack).toBeDefined(), bounded);
      await settle();
      await act(async () => goBack!());
      returned = true;
    }
    const outcome = await send.mock.results[0]!.value;
    await settle();
    const afterFirst = (await storage.listSavedGeneratedReportReferences())
      .length;
    const now = currentSession();
    refuseTime = false;
    // Asking again leaves one stored entry.
    await submitHealthSummaryMemoryMessage(fixture.question);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2), bounded);
    await send.mock.results[1]!.value;
    await settle();
    const afterSecond = (await storage.listSavedGeneratedReportReferences())
      .length;
    return {
      hit,
      returned,
      last: now.messages.at(-1),
      awayCommits,
      outcome,
      afterFirst,
      afterSecond,
      beforeMessages,
      afterMessages: now.messages.map(m => m.content),
      error: now.error,
    };
  } finally {
    view?.store.dispose();
    await view?.unmount();
    restore();
    alert.mockRestore();
    AppState.currentState = previousState;
    f.close();
  }
}

const cases = (
  moments: readonly (SaveMoment | ModelStep)[],
  changes: readonly Parameters<typeof runSectionSaveMoment>[2][],
) =>
  moments.flatMap(moment =>
    changes.flatMap(change =>
      (['on-device', 'cloud'] as const).map(
        where => [moment, change, where] as const,
      ),
    ),
  );

describe('approved health summary section save across departure, lock, stop and expiry', () => {
  it.each([
    ...cases(['in-write', 'after-commit'], ['leave', 'lock']),
    ...cases(['after-commit'], ['stop', 'expire']),
    ...cases(Object.keys(modelSteps) as ModelStep[], [
      'leave',
      'another conversation',
    ]),
  ])(
    'stores once and reports saved on %s %s (%s)',
    async (moment, change, where) => {
      const r = await runSectionSaveMoment(where, moment, change);
      expect(r.hit).toBe(1);
      expect(r.returned).toBe(change !== 'stop');
      expect(r.awayCommits).toBe(0);
      expect(r.afterFirst).toBe(1);
      expect(r.afterSecond).toBe(1);
      const answer = t('savedMemory.generatedReportHealthSummarySectionSaved');
      expect(r.outcome).toMatchObject({ status: 'answer', answer });
      expect(r.last?.content).toBe(answer);
      expect(r.last?.incomplete).toBeFalsy();
      expect(r.afterMessages.slice(0, r.beforeMessages.length)).toEqual(
        r.beforeMessages,
      );
      expect(r.error).toBe('');
    },
    30000,
  );

  it.each(cases(['in-write'], ['stop', 'expire']))(
    'stores nothing on %s %s (%s)',
    async (moment, change, where) => {
      const r = await runSectionSaveMoment(where, moment, change);
      expect(r.hit).toBe(1);
      expect(r.afterFirst).toBe(0);
      expect(r.outcome).toMatchObject({ status: 'failure' });
      expect(r.last).toMatchObject({ content: '', incomplete: true });
    },
    30000,
  );
});
