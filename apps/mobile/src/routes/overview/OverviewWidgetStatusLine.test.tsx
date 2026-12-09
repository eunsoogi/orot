import { act, render, screen } from '@testing-library/react-native';
import { AppButton } from '../../layout/AppButton';
import { appColors } from '../../layout/appColors';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewWidgetStatusLine } from './OverviewWidgetStatusLine';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';

const hidden = { includeHiddenElements: true };
type Node = ReturnType<typeof screen.getByTestId>;

function propsWith(node: Node, key: string): Record<string, unknown>[] {
  return [
    ...(key in node.props ? [node.props] : []),
    ...node.children.flatMap(child =>
      typeof child === 'string' ? [] : propsWith(child, key),
    ),
  ];
}

function line(reduceMotion = false, hideSpinner = false) {
  return (
    <NavigationMotionContext.Provider value={reduceMotion}>
      <OverviewWidgetStatusLine
        loading
        loadingText="loading"
        errorText="failed"
        hideSpinner={hideSpinner}
        testID="line"
      />
    </NavigationMotionContext.Provider>
  );
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('the shared line reserves its space, then shows a hidden 20pt spinner', async () => {
  await render(line());
  expect(screen.getByTestId('line-reserved', hidden)).toBeTruthy();
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.delay - 1),
  );
  expect(screen.queryByTestId('line-progress', hidden)).toBeNull();
  await act(async () => jest.advanceTimersByTime(1));
  const slot = screen.getByTestId('line-progress', hidden);
  expect(slot).toHaveProp('accessibilityElementsHidden', true);
  const [progress] = propsWith(slot, 'color');
  expect(progress?.color).toBe(appColors.secondary);
  expect(propsWith(slot, 'symbolName')).toHaveLength(0);
  expect(screen.getByTestId('line')).toHaveTextContent('loading');
  expect(screen.getByTestId('line')).toHaveProp(
    'accessibilityLiveRegion',
    'none',
  );
});

test('Reduce Motion shows a still clock instead of the spinner', async () => {
  await render(line(true));
  await act(async () => jest.advanceTimersByTime(overviewLoadingTiming.delay));
  const slot = screen.getByTestId('line-progress', hidden);
  expect(propsWith(slot, 'symbolName')).toEqual([
    expect.objectContaining({ symbolName: 'clock', pointSize: 18 }),
  ]);
});

test('only a failure is an alert, also after the shared time-out', async () => {
  await render(line());
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout),
  );
  expect(screen.getByTestId('line')).toHaveTextContent('failed');
  expect(screen.getByTestId('line')).toHaveProp('accessibilityRole', 'alert');
  expect(screen.queryByTestId('line-progress', hidden)).toBeNull();
});

test('a card whose own action spins shows no second spinner', async () => {
  await render(
    <OverviewArtifactWidget
      intent="daily-report"
      state={{ status: 'loading' }}
      onCreate={jest.fn()}
      actionBusy
    />,
  );
  await act(async () => jest.advanceTimersByTime(overviewLoadingTiming.delay));
  const id = 'overview-artifact-daily-report';
  expect(screen.getByTestId(`${id}-status`)).toBeTruthy();
  expect(screen.queryByTestId(`${id}-status-progress`, hidden)).toBeNull();
  expect(screen.getByTestId(`${id}-create-progress`, hidden)).toBeTruthy();
});

test('a busy button keeps its spinner, or a still clock under Reduce Motion', async () => {
  const button = (reduceMotion: boolean) => (
    <NavigationMotionContext.Provider value={reduceMotion}>
      <AppButton title="Make" busy testID="make" onPress={jest.fn()} />
    </NavigationMotionContext.Provider>
  );
  const view = await render(button(false));
  expect(screen.getByTestId('make-progress', hidden).type).toBe(
    'ActivityIndicator',
  );
  await act(async () => view.rerender(button(true)));
  const still = screen.getByTestId('make-progress', hidden);
  expect(still).toHaveProp('accessibilityElementsHidden', true);
  expect(propsWith(still, 'symbolName')).toEqual([
    expect.objectContaining({ symbolName: 'clock', pointSize: 16 }),
  ]);
});
