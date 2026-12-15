import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { notifyChatGPTAccountChanged } from '../../providers/selection/chatGPTServices';
import { t } from '../../i18n';
import type { HealthPatternScreenOutcome } from './healthPatternScreenTypes';
import {
  appStateHarness,
  setup,
  question,
  answer,
  output,
} from './testSupport/overviewHealthPatternAppStateFixtures';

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
