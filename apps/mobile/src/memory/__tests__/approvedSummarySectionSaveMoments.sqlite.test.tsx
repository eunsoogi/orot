import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import { waitFor } from '@testing-library/react-native';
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

afterEach(() => {
  jest.restoreAllMocks();
});

async function runSectionSaveMoment(
  where: 'on-device' | 'cloud',
  moment: SaveMoment,
  change: 'leave' | 'lock' | 'stop' | 'expire',
) {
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
    moment,
    armed: () => true,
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

  let view:
    Awaited<ReturnType<typeof mountHealthSummaryConversation>> | undefined;
  try {
    const { model, selectedAi, consent } = healthSummarySectionSelectedModel(
      {
        ...apple,
        provider: {
          ...apple.provider,
          generate: healthSummarySectionModel(
            fixture,
            () => {},
            Promise.resolve(),
          ),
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
    const sendRagMessage = jest.fn();
    const loadSavedVisitQuestions = jest.fn();
    const integration = createConversationSummaryIntegration({
      selectedAi,
      consent,
      loadData,
      sendRagMessage,
      loadSavedVisitQuestions,
      dependencies: {},
      registry: new LocalEvidenceReferenceRegistry(),
    });
    const send = jest.fn(integration.sendRagMessage);
    const sessionOptions = integration.conversationSessionOptions();
    view = await mountHealthSummaryConversation(sessionOptions, send);
    const currentSession = () =>
      view!.store
        .getSnapshot()
        .sessions.find(s => s.id === view!.store.getSnapshot().activeId)!;
    stop = () => view!.store.cancel(view!.store.getSnapshot().activeId);
    const beforeMessages = currentSession().messages.map(m => m.content);
    await submitHealthSummaryMemoryMessage(fixture.question);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1), bounded);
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
  moments: readonly SaveMoment[],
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
