import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import type { SummaryState } from './OverviewHealthSummaryResult';
import { startupSummaryFallbackPresentation } from './startupCanonicalReportPresentation';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';

const testID = 'overview-artifact-health-summary';

function summary(
  state: SummaryState,
  action: Parameters<typeof startupSummaryFallbackPresentation>[5],
  reload: () => void,
  readFailed = false,
) {
  return startupSummaryFallbackPresentation(
    state,
    false,
    () => true,
    true,
    jest.fn(),
    action,
    undefined,
    readFailed,
    false,
    reload,
  ).view;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('a disabled Health Summary action states its conversation cause (#3261)', async () => {
  await render(
    summary(
      { status: 'empty' },
      { disabled: true, busy: false, blocked: { reason: 'answering' } },
      jest.fn(),
    ),
  );
  expect(screen.getByTestId(`${testID}-create`)).toBeDisabled();
  expect(screen.getByTestId(`${testID}-create-blocked`)).toHaveTextContent(
    t('overview.widget.blocked.answering'),
  );
});

test('a first Health Summary read that times out offers to read again', async () => {
  const reload = jest.fn();
  await render(
    summary({ status: 'loading' }, { disabled: false, busy: false }, reload),
  );
  expect(screen.queryByTestId(`${testID}-retry`)).toBeNull();
  await act(async () => {
    jest.advanceTimersByTime(overviewLoadingTiming.timeout);
  });
  expect(screen.getByText(t('overview.widget.summary.error'))).toBeVisible();
  await fireEvent.press(screen.getByTestId(`${testID}-retry`));
  expect(reload).toHaveBeenCalledTimes(1);
});

test('a settled empty Health Summary without a failed read offers no re-read', async () => {
  await render(
    summary({ status: 'empty' }, { disabled: false, busy: false }, jest.fn()),
  );
  expect(screen.getByText(t('overview.widget.summary.empty'))).toBeVisible();
  expect(screen.queryByTestId(`${testID}-retry`)).toBeNull();
});
