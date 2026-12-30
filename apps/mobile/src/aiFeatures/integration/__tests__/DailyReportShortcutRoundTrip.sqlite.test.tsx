import '../../../../test-support/mocks/safeArea';
import {
  reportRoundTripData,
  seedReportObservation,
  reportRoundTripDependencies,
} from '../testSupport/dailyReportRoundTripData';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { apple } from '../testSupport/featureServiceFixtures';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import * as dailySnapshot from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { dailyConversationReportHeadings } from '../../../ragConversation/dailyConversationReportTemplate';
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

test('real Daily shortcut keeps verified receipt and durable reopen after a transient freshness read failure', async () => {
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
  const proof = jest.spyOn(dailySnapshot, 'readDailyReportSnapshot');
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

    await act(async () => {
      mark('verified-response-start');
      acknowledge!();
    });
    await waitFor(() => expect(outgoing()).toHaveTextContent(/읽음/));
    mark('mounted-read');
    const heading = '오늘의 핵심';
    expect(screen.queryByText(heading)).toBeNull();
    expect(stages()).not.toContain('final-output');
    proof.mockClear();
    proof.mockRejectedValueOnce(new Error('Local freshness read unavailable.'));
    await act(async () => completion.release());

    expect(await screen.findByText(heading)).toBeVisible();
    expect(screen.queryByText('오늘 기록의 흐름')).toBeNull();
    // Same live run: the interrupted post-provider read, exact reproof, and final publication proof.
    expect(proof).toHaveBeenCalledTimes(3);
    expect(
      (
        await Promise.allSettled(proof.mock.results.map(result => result.value))
      ).map(result => result.status),
    ).toEqual(['rejected', 'fulfilled', 'fulfilled']);

    await waitFor(async () =>
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      ),
    );

    const expectedHeadings = dailyConversationReportHeadings().filter(label =>
      screen.queryByText(label),
    );
    expect(expectedHeadings.length).toBeGreaterThan(0);
    const observation = /기록된 심박수 측정값은 72 회\/분이에요\./;
    const quiet = '확인한 기록에서 눈여겨볼 변화나 예외는 찾지 못했어요.';
    expect(screen.getByText(observation)).toBeVisible();
    expect(screen.queryByText(quiet)).toBeNull();
    const attempts = generate.mock.calls.length;
    expect(attempts).toBeGreaterThan(0);
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
    await feature.reopen();
    expect(await screen.findByText(heading)).toBeVisible();
    expect(screen.getByText(observation)).toBeVisible();
    expect(screen.queryByText(quiet)).toBeNull();
    for (const label of expectedHeadings)
      expect(screen.getByText(label)).toBeVisible();
    expect(generate).toHaveBeenCalledTimes(attempts);
    expect(stages()).toEqual([
      'tap',
      'lookup-entered',
      'lookup-unblocked',
      'provider-dispatch',
      'verified-response-start',
      'mounted-read',
      'final-output',
    ]);
    expect(
      milestones.every(
        (item, index) =>
          index === 0 || item.elapsed >= milestones[index - 1]!.elapsed,
      ),
    ).toBe(true);
  } finally {
    proof.mockRestore();
    lookup.release();
    completion.release();
    await feature.close();
  }
});
