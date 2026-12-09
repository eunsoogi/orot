import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';

const id = 'overview-artifact-daily-report';

function widget(status: 'loading' | 'empty' | 'error', onRetry?: () => void) {
  return (
    <OverviewArtifactWidget
      intent="daily-report"
      state={{ status }}
      onCreate={jest.fn()}
      onRetry={onRetry}
    />
  );
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('a read that ends within the delay never shows the loading line', async () => {
  const view = await render(widget('loading'));
  expect(
    screen.getByTestId(`${id}-status-reserved`, {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  expect(screen.queryByText(t('overview.widget.daily.loading'))).toBeNull();
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.delay - 1),
  );
  await act(async () => view.rerender(widget('empty')));
  expect(screen.getByTestId(`${id}-status`)).toHaveTextContent(
    t('overview.widget.daily.empty'),
  );
  // The action keeps its place across loading and empty.
  expect(screen.getByTestId(`${id}-create`)).toBeEnabled();
});

test('a shown loading line stays for the minimum before the empty state', async () => {
  const view = await render(widget('loading'));
  await act(async () => jest.advanceTimersByTime(overviewLoadingTiming.delay));
  const status = screen.getByTestId(`${id}-status`);
  expect(status).toHaveTextContent(t('overview.widget.daily.loading'));
  expect(status).toHaveProp('accessibilityLiveRegion', 'none');
  await act(async () => view.rerender(widget('empty')));
  expect(screen.getByTestId(`${id}-status`)).toHaveTextContent(
    t('overview.widget.daily.loading'),
  );
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.minimum),
  );
  expect(screen.getByTestId(`${id}-status`)).toHaveTextContent(
    t('overview.widget.daily.empty'),
  );
});

test('a read still open after the time-out is shown as a failed read with re-read', async () => {
  const retry = jest.fn();
  await render(widget('loading', retry));
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout),
  );
  const status = screen.getByTestId(`${id}-status`);
  expect(status).toHaveTextContent(t('overview.widget.daily.error'));
  expect(status).toHaveProp('accessibilityRole', 'alert');
  await fireEvent.press(screen.getByTestId(`${id}-retry`));
  expect(retry).toHaveBeenCalledTimes(1);
  // The explicit re-read restarts the time-out; the line shows loading again.
  expect(screen.getByTestId(`${id}-status`)).toHaveTextContent(
    t('overview.widget.daily.loading'),
  );
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout),
  );
  expect(screen.getByTestId(`${id}-status`)).toHaveTextContent(
    t('overview.widget.daily.error'),
  );
});
