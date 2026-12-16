import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { notifyChatGPTAccountChanged } from '../../providers/selection/chatGPTServices';
import { deferred } from '../../../test-support/deferred';
import { t } from '../../i18n';
import type { HealthPatternScreenOutcome } from './healthPatternScreenTypes';
import {
  appStateHarness,
  setup,
  question,
  answer,
  output,
} from './testSupport/overviewHealthPatternAppStateFixtures';

test.each([
  'unavailable',
  'cancelled',
  'failure',
  'wrong window',
  'no owner',
] as const)(
  'pending and %s summaries never receive the authorized display minimum',
  async kind => {
    const os = appStateHarness();
    const f = setup();
    const pending = deferred();
    if (kind === 'no owner') f.acquire.mockResolvedValueOnce(undefined);
    f.read.mockImplementationOnce(async ({ window }) => {
      await pending.promise;
      if (kind === 'failure') throw new Error('Synthetic read failure');
      if (kind === 'wrong window')
        return {
          status: 'ready',
          window: { ...window, fromInclusive: '2001-01-01T00:00:00.000Z' },
          availability: [],
        };
      return { status: kind === 'cancelled' ? 'cancelled' : 'unavailable' };
    });
    try {
      await render(f.ui);
      if (kind !== 'no owner') {
        await waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
        expect(screen.getByText(t('healthPatterns.preparing'))).toBeVisible();
        expect(screen.queryByTestId('health-pattern-question-0')).toBeNull();
      }
      await act(async () => pending.resolve());
      expect(await screen.findByText(t('healthPatterns.denied'))).toBeVisible();
      expect(screen.queryByTestId('health-pattern-question-0')).toBeNull();
      expect(screen.queryByTestId('health-pattern-other-questions')).toBeNull();
      expect(screen.queryByText(t('healthPatterns.noQuestions'))).toBeNull();
      expect(f.launch).not.toHaveBeenCalled();
      if (kind === 'no owner') expect(f.read).not.toHaveBeenCalled();
    } finally {
      pending.resolve();
      os.restore();
    }
  },
);

test('keeps a settled answer and question across app phases, without automatic reads or launches', async () => {
  const os = appStateHarness();
  const f = setup();
  try {
    await render(f.ui);
    await screen.findByTestId('health-pattern-other-questions');
    const title = question().props.accessibilityLabel;
    await fireEvent.press(question());
    await waitFor(() => expect(answer()).toBeVisible());
    await act(async () => {
      os.set('inactive');
      expect(answer()).toBeVisible();
      os.set('background');
    });
    expect(answer()).toBeVisible();
    expect(question().props.accessibilityLabel).toBe(title);
    expect(question()).toBeEnabled();
    expect(screen.getByTestId('health-pattern-other-questions')).toBeVisible();
    await fireEvent.press(question());
    expect(f.launch).toHaveBeenCalledTimes(1);
    await act(async () => os.set('active'));
    expect(answer()).toBeVisible();
    expect(question()).toBeEnabled();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.acquire).toHaveBeenCalledTimes(1);
    await fireEvent.press(
      screen.getByRole('tab', {
        name: t('healthPatterns.period', { weeks: 8 }),
      }),
    );
    await waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
  } finally {
    os.restore();
  }
});

test.each(['source', 'account'] as const)(
  'signaled %s retirement while inactive clears the retained answer',
  async loss => {
    const os = appStateHarness();
    const f = setup();
    try {
      await render(f.ui);
      await screen.findByTestId('health-pattern-other-questions');
      await fireEvent.press(question());
      await waitFor(() => expect(answer()).toBeVisible());
      await act(async () => os.set('background'));
      await act(async () =>
        loss === 'account' ? notifyChatGPTAccountChanged() : f.revoke(),
      );
      expect(answer()).toBeNull();
      await act(async () => os.set('active'));
      expect(answer()).toBeNull();
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(f.launch).toHaveBeenCalledTimes(1);
    } finally {
      os.restore();
    }
  },
);

test('a batched background round-trip retires the pending action without clearing the earlier answer', async () => {
  const os = appStateHarness();
  const f = setup();
  let settle: ((outcome: HealthPatternScreenOutcome) => void) | undefined;
  try {
    await render(f.ui);
    await screen.findByTestId('health-pattern-other-questions');
    await fireEvent.press(question());
    await waitFor(() => expect(answer()).toBeVisible());
    f.launch.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          settle = resolve;
        }),
    );
    await fireEvent.press(question());
    await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(2));
    await act(async () => {
      os.set('inactive');
      os.set('background');
      os.set('active');
      settle?.({ ...output, statement: '늦은 합성 결과' });
    });
    expect(f.launch.mock.calls[1]?.[2].signal.aborted).toBe(true);
    expect(screen.queryByText('늦은 합성 결과')).toBeNull();
    expect(screen.getByText(output.statement)).toBeVisible();
    expect(f.read).toHaveBeenCalledTimes(1);
  } finally {
    os.restore();
  }
});
