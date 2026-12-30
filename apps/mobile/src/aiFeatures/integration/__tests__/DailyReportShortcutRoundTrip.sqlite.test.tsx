import '../../../../test-support/mocks/safeArea';
import {
  reportRoundTripData,
  seedReportObservation,
  reportRoundTripDependencies,
} from '../testSupport/dailyReportRoundTripData';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { expectReceivedAndReopened } from '../testSupport/dailyReportReceived';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { apple } from '../testSupport/featureServiceFixtures';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import {
  providerSuccess,
  type LanguageModelExecutionOptions,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { giveDailyReportDatabase } from '../testSupport/dailyReportOpeners';

jest.mock('../openDailyReportDatabase');

function held() {
  let release!: () => void;
  const done = new Promise<void>(resolve => {
    release = resolve;
  });
  return { done, release };
}

test('real Daily shortcut keeps the verified receipt and opens again after a restart', async () => {
  const lookup = held();
  const completion = held();
  const milestones: { stage: string; elapsed: number }[] = [];
  const started = performance.now();
  const mark = (stage: string) =>
    milestones.push({ stage, elapsed: performance.now() - started });
  const stages = () => milestones.map(item => item.stage);
  let acknowledge: (() => void) | undefined;
  const generate = jest.fn(
    async (
      request: LanguageModelRequest,
      options?: LanguageModelExecutionOptions,
    ) => {
      const message = request.messages.find(item => item.role === 'user');
      let facts: unknown;
      try {
        if (message?.role === 'user' && typeof message.content === 'string')
          facts = JSON.parse(message.content).facts;
      } catch {
        /* The optional opening is plain text. */
      }
      if (!Array.isArray(facts))
        return providerSuccess({
          text: '',
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      mark('provider-dispatch');
      acknowledge = options?.onResponseStarted;
      await completion.done;
      mark('final-output');
      return providerSuccess({
        text: '{"type":"result","value":{"indexes":[0]}}',
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    },
  );
  const provider = { ...apple.provider, generate, stream: undefined };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(async database => {
    const repository = await seedReportObservation(database);
    giveDailyReportDatabase(database);
    const data = reportRoundTripData(database, repository);
    const dependencies = reportRoundTripDependencies(provider, data);
    return {
      services: createAiFeatureServices(consent, dependencies),
      dependencies,
      consent,
    };
  });
  try {
    await feature.mount();

    const database = feature.database();
    jest.mocked(openDailyReportDatabase).mockImplementationOnce(async () => {
      mark('lookup-entered');
      await lookup.done;
      mark('lookup-unblocked');
      return database;
    });
    mark('tap');
    await fireEvent.press(screen.getByTestId('daily-report-request'));
    await waitFor(() => expect(stages()).toEqual(['tap', 'lookup-entered']));
    const outgoing = () => screen.getByTestId('conversation-message-receipt');
    expect(outgoing()).toHaveTextContent(/전송 중/);
    expect(generate).not.toHaveBeenCalled();

    await act(async () => lookup.release());
    await waitFor(() => expect(acknowledge).toBeDefined());
    expect(stages()).toEqual([
      'tap',
      'lookup-entered',
      'lookup-unblocked',
      'provider-dispatch',
    ]);
    expect(outgoing()).toHaveTextContent(/보냄/);
    expect(outgoing()).not.toHaveTextContent(/읽음/);

    await expectReceivedAndReopened({
      feature,
      generate,
      milestones,
      mark,
      acknowledge: () => acknowledge!(),
      release: completion.release,
    });
  } finally {
    lookup.release();
    completion.release();
    await feature.close();
  }
});
