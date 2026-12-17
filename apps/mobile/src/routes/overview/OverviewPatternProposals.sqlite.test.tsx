import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import * as generation from '../../agent/execution/consentGeneration';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { notifyChatGPTAccountChanged } from '../../providers/selection/chatGPTServices';
import { t } from '../../i18n';
import { confirmHealthPatternRecommendationGeneration } from '../../healthEvidence/healthContext/healthPatternSummary';
import {
  ownedPatternScreenFixture as fixture,
  modelResult,
  other,
  rows,
} from './testSupport/ownedPatternScreenFixture';
const pressure = {
  exposure: 'systolic-pressure',
  outcome: 'systolic-pressure',
  alignment: 'same_civil_day',
  group: 'weekday_vs_weekend_observed',
  questionAst: ['outcome', 'comparison', 'similarity'],
};
const worded = '수축기 혈압의 기록은 평일과 주말 사이에 비슷했나요?';
const valid = modelResult({ plans: [pressure] });
beforeAll(() => {
  jest
    .spyOn(generation, 'createConsentGeneration')
    .mockReturnValue('a'.repeat(64));
});
afterAll(() => jest.restoreAllMocks());
const ask = async () => fireEvent.press(await other());

test('an explicit gesture reaches the selected model on a live summary and can be repeated after returning', async () => {
  const f = fixture();
  try {
    f.generate.mockResolvedValue(
      modelResult({
        plans: [
          { ...pressure, questionAst: undefined },
          pressure,
          pressure,
          { ...pressure, outcome: 'unsupported' },
        ],
      }),
    );
    const storage = await f.mount('daily', 1);
    let requests = 0;
    for (const weeks of [4, 8, 2]) {
      if (weeks !== 4)
        await fireEvent.press(
          screen.getByRole('tab', {
            name: t('healthPatterns.period', { weeks }),
          }),
        );
      const button = await other();
      const count = rows().length;
      expect(count).toBe(3);
      const read = f.summary.mock.calls.at(-1)![0];
      const summary = await f.summary.mock.results.at(-1)!.value;
      expect(read.signal.aborted).toBe(false);
      expect(await confirmHealthPatternRecommendationGeneration(summary)).toBe(
        true,
      );
      expect(f.recommend).toHaveBeenCalledTimes(requests);
      expect(screen.queryByText(worded)).toBeNull();
      expect(f.generate).toHaveBeenCalledTimes(requests);
      await fireEvent.press(button);
      requests++;
      await waitFor(() => expect(f.generate).toHaveBeenCalledTimes(requests));
      expect(await screen.findByText(worded)).toBeVisible();
      expect(f.recommend).toHaveBeenCalledTimes(requests);
      expect(f.recommend.mock.calls.at(-1)![0].summary).toBe(summary);
      expect(await confirmHealthPatternRecommendationGeneration(summary)).toBe(
        true,
      );
      expect(rows().length).toBe(count);
      const requested = read.window;
      const wire = JSON.stringify(f.generate.mock.calls.at(-1)![0].messages);
      expect(wire).toContain(requested.fromInclusive);
      expect(wire).toContain(requested.toExclusive);
      expect(wire).not.toMatch(
        /synthetic\.watch|test\.cuff|weight-\d+|sleep-\d+|comparablePairs|selectedReferenceCount|lowerCount|upperCount/,
      );
    }
    const reads = f.summary.mock.calls.length;
    for (const phase of ['inactive', 'background', 'active'] as const) {
      await act(async () => f.setPhase(phase));
      expect(screen.getByText(worded)).toBeVisible();
      expect(f.generate).toHaveBeenCalledTimes(requests);
      expect(f.summary).toHaveBeenCalledTimes(reads);
    }
    await fireEvent.press(await other());
    await waitFor(() => expect(f.generate).toHaveBeenCalledTimes(requests + 1));
    await other();
    expect(screen.getByText(worded)).toBeVisible();
    expect(await storage.listCompletionIdentities()).toEqual([]);
  } finally {
    await f.close();
  }
});

test('unusable or failed retries keep the last grounded wording, including after an interrupted lifetime', async () => {
  const f = fixture();
  try {
    const storage = await f.mount('pressure');
    f.generate.mockResolvedValueOnce(valid);
    await ask();
    expect(await screen.findByText(worded)).toBeVisible();
    const prior = rows().map(row => row.props.accessibilityLabel);
    let calls = 1;
    for (const plans of [
      [],
      [{ ...pressure, outcome: 'unsupported' }],
      [{ ...pressure, claim: 'invented diagnosis' }],
      [{ ...pressure, questionAst: ['comparison', 'outcome', 'cause'] }],
      [null],
      Array(7).fill(pressure),
    ]) {
      f.generate.mockResolvedValueOnce(modelResult({ plans }));
      await ask();
      await other();
      expect(f.generate).toHaveBeenCalledTimes(++calls);
      expect(rows().map(row => row.props.accessibilityLabel)).toEqual(prior);
    }
    await act(async () => f.lock());
    expect(screen.getByText(worded)).toBeVisible();
    await act(async () => f.unlock());
    expect(f.generate).toHaveBeenCalledTimes(calls);
    f.generate.mockRejectedValueOnce(new Error('Synthetic network failure'));
    await ask();
    await other();
    expect(f.generate).toHaveBeenCalledTimes(calls + 1);
    expect(rows().map(row => row.props.accessibilityLabel)).toEqual(prior);
    expect(f.launch).not.toHaveBeenCalled();
    expect(await storage.listCompletionIdentities()).toEqual([]);
  } finally {
    await f.close();
  }
});

test.each(['period', 'account', 'revoked', 'background', 'lock'] as const)(
  '%s retires a pending explicit request and a late response never changes the new list',
  async edge => {
    const f = fixture();
    const pending = deferred<typeof valid>();
    const losesOwner = edge === 'account' || edge === 'revoked';
    try {
      const storage = await f.mount('pressure');
      f.generate.mockReturnValueOnce(pending.promise);
      await ask();
      await waitFor(() => expect(f.generate).toHaveBeenCalledTimes(1));
      // The pressure fixture has only supported weight and blood-pressure plans.
      const backedLabels = rows().map(row => row.props.accessibilityLabel);
      expect(backedLabels).toHaveLength(2);
      const request = f.recommend.mock.calls[0]![0];
      expect(request.isCurrent()).toBe(true);
      if (edge === 'period') {
        await fireEvent.press(screen.getByTestId('health-pattern-period-2'));
        await other();
      } else if (losesOwner) {
        await act(async () => {
          if (edge === 'account') notifyChatGPTAccountChanged();
          else await settingsConsentAuthority('conversation').revoke();
        });
        expect(
          await screen.findByText(t('healthPatterns.denied')),
        ).toBeVisible();
      } else {
        await act(async () =>
          edge === 'lock' ? f.lock() : f.setPhase('background'),
        );
        expect(rows().map(row => row.props.accessibilityLabel)).toEqual(
          backedLabels,
        );
        await act(async () =>
          edge === 'lock' ? f.unlock() : f.setPhase('active'),
        );
        await other();
      }
      expect(request.signal.aborted).toBe(true);
      expect(request.isCurrent()).toBe(false);
      await act(async () => pending.resolve(valid));
      expect(screen.queryByText(worded)).toBeNull();
      if (edge === 'period') expect(rows()).toHaveLength(2);
      else
        expect(rows().map(row => row.props.accessibilityLabel)).toEqual(
          losesOwner ? [] : backedLabels,
        );
      expect(f.generate).toHaveBeenCalledTimes(1);
      expect(f.summary).toHaveBeenCalledTimes(edge === 'period' ? 2 : 1);
      expect(f.launch).not.toHaveBeenCalled();
      expect(await storage.listCompletionIdentities()).toEqual([]);
    } finally {
      pending.resolve(valid);
      await f.close();
    }
  },
);

test('the graph deadline retires an unresponsive provider without overwriting the menu or retrying', async () => {
  const f = fixture();
  const pending = deferred<typeof valid>();
  try {
    await f.mount('pressure');
    const prior = rows().map(row => row.props.accessibilityLabel);
    f.generate.mockReturnValueOnce(pending.promise);
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    await ask();
    await waitFor(() => expect(f.generate).toHaveBeenCalledTimes(1));
    const signal = f.generate.mock.calls[0]![1]?.signal;
    expect(signal?.aborted).toBe(false);
    await act(async () => jest.advanceTimersByTimeAsync(15_001));
    expect(signal?.aborted).toBe(true);
    await other();
    await act(async () => pending.resolve(valid));
    expect(rows().map(row => row.props.accessibilityLabel)).toEqual(prior);
    expect(f.generate).toHaveBeenCalledTimes(1);
  } finally {
    pending.resolve(valid);
    jest.useRealTimers();
    await f.close();
  }
});

test('an attested reverse relation joins the same list, then only a tap reads it and stores its result', async () => {
  const f = fixture();
  const text = '같은 날의 수축기 혈압에 따라 체중에 차이가 있었나요?';
  try {
    const storage = await f.mount('dense');
    expect(screen.queryByText(text)).toBeNull();
    f.generate.mockResolvedValueOnce(
      modelResult({
        plans: [
          {
            ...pressure,
            group: 'lower_vs_upper_observed',
            outcome: 'body-mass',
            questionAst: ['comparison', 'outcome', 'difference'],
          },
        ],
      }),
    );
    await ask();
    const button = await screen.findByRole('button', { name: text });
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(f.launch).not.toHaveBeenCalled();
    expect(await storage.listCompletionIdentities()).toHaveLength(0);
    await fireEvent.press(button);
    expect(await screen.findByTestId('health-pattern-result')).toBeVisible();
    expect(f.launch).toHaveBeenCalledTimes(1);
    expect(f.launch.mock.calls[0]![0].plan.id).toBe(
      'same_civil_day:systolic-pressure:body-mass:lower_vs_upper_observed',
    );
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(await storage.listCompletionIdentities()).toHaveLength(1);
  } finally {
    await f.close();
  }
});
