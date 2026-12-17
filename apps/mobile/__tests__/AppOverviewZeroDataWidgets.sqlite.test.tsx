import { requestSharedBack } from '../test-support/requestSharedBack';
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
const patternLauncher = 'overview-open-analysis-health-summary';
const legacyCreate = 'overview-artifact-health-summary-create';
const possibilityLauncher = 'overview-open-analysis-possibilities';
const possibilityCreate = 'overview-create-possibility';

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
 * saved report. On launch and foreground return, the saved-report reads
 * settle empty, the new pattern route offers no unadmitted question or model
 * recommendation, and Disease Possibility retains its create action. */
test('zero data keeps the pattern route idle and Disease Possibility usable after launch and foreground return', async () => {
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
      expect(screen.queryByTestId(legacyCreate, hidden)).toBeNull();
      expect(screen.queryByTestId(possibilityCreate, hidden)).toBeNull();
    };
    const back = () => requestSharedBack();
    noInlineCreate();
    await fireEvent.press(screen.getByTestId(patternLauncher));
    const pattern = await screen.findByTestId('overview-health-pattern');
    expect(
      within(pattern).getByRole('header', { name: t('healthPatterns.title') }),
    ).toBeVisible();
    expect(
      within(pattern).queryByTestId(/^health-pattern-question-/),
    ).toBeNull();
    expect(
      within(pattern).queryByTestId('health-pattern-other-questions'),
    ).toBeNull();
    expect(
      screen.queryByTestId('overview-analysis-health-summary', hidden),
    ).toBeNull();
    expect(screen.queryByTestId('overview-analysis-back', hidden)).toBeNull();
    noInlineCreate();
    await back();
    await screen.findByTestId(patternLauncher);

    await fireEvent.press(screen.getByTestId(possibilityLauncher));
    const possibility = await screen.findByTestId(
      'overview-analysis-possibilities',
    );
    await waitFor(() =>
      expect(within(possibility).getByTestId(possibilityCreate)).toBeEnabled(),
    );
    expect(screen.queryByTestId(legacyCreate, hidden)).toBeNull();
    expect(screen.queryByTestId('overview-analysis-back', hidden)).toBeNull();
    await back();
    await screen.findByTestId(possibilityLauncher);
    noInlineCreate();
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
