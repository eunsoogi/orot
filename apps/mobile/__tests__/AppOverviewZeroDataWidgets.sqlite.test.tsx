import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { recordStartupTimeline } from '../test-support/startupSavedReportTimeline';
import { startupSplashCeilingMs } from '../src/appEntry/StartupOverviewCanonicalEntry';
import { t } from '../src/i18n';

jest.setTimeout(60_000);

const loading = [
  t('overview.widget.summary.loading'),
  '저장한 질병 가능성 보고서를 확인하고 있어요.',
];
const failed = [
  t('overview.widget.summary.error'),
  '저장한 질병 가능성 보고서를 불러오지 못했어요.',
];
const actions = [
  [
    'overview-open-analysis-health-summary',
    'overview-artifact-health-summary-create',
  ],
  ['overview-open-analysis-possibilities', 'overview-create-possibility'],
];

/** The last committed state of a card, with the phase that rendered it. */
function last(events: readonly { event: string }[], card: string) {
  const pattern = new RegExp(`^card ${card} (startup|live) (\\w+) shown$`);
  for (const { event } of [...events].reverse()) {
    const match = pattern.exec(event);
    if (match) return `${match[1]} ${match[2]}`;
  }
}

/** #3260 (device: a chosen model, no saved report): the configured App over
 * a migrated archive set up like a real one, with no conversation and no
 * saved report. On a cold launch and after a background return, Health
 * Record Summary and Disease Possibility settle empty (nothing to read is not
 * a failed read) with their create and request actions enabled. */
test('a chosen model with no saved report settles both report widgets empty with their actions enabled', async () => {
  let lifecycle: ((state: AppStateStatus) => void)[] = [];
  jest.mocked(AppState.addEventListener).mockImplementation((_, listener) => {
    lifecycle.push(listener);
    return {
      remove: () => {
        lifecycle = lifecycle.filter(entry => entry !== listener);
      },
    };
  });
  const timeline = await recordStartupTimeline({
    name: 'zero-data',
    seed: 'no conversation',
  });
  const settled = async () => {
    await waitFor(
      () => {
        expect(last(timeline.events, 'summary')).toBe('live empty');
        expect(last(timeline.events, 'possibility')).toBe('live empty');
      },
      { timeout: 10_000, interval: 50 },
    );
    const hidden = { includeHiddenElements: true };
    const noInlineCreate = () => {
      for (const [, create] of actions)
        expect(screen.queryByTestId(create, hidden)).toBeNull();
    };
    noInlineCreate();
    for (const [launcher, create] of actions) {
      await fireEvent.press(screen.getByTestId(launcher));
      const detail = await screen.findByTestId(
        launcher.replace('overview-open-', 'overview-'),
      );
      await waitFor(() =>
        expect(within(detail).getByTestId(create)).toBeEnabled(),
      );
      for (const [otherLauncher, otherCreate] of actions)
        if (otherLauncher !== launcher)
          expect(screen.queryByTestId(otherCreate, hidden)).toBeNull();
      expect(screen.queryByTestId('overview-analysis-back', hidden)).toBeNull();
      await fireEvent.press(screen.getByTestId('navigation-back'));
      await screen.findByTestId(launcher);
      noInlineCreate();
    }
    for (const text of [...loading, ...failed])
      expect(screen.queryByText(text)).toBeNull();
  };
  try {
    await timeline.settle(startupSplashCeilingMs + 10_000);
    await settled();
    for (const phase of ['background', 'active'] as const)
      await act(async () => {
        AppState.currentState = phase;
        lifecycle.forEach(listener => listener(phase));
      });
    await settled();
  } finally {
    await timeline.finish();
  }
});
