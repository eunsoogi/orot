import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import type { SymptomSummaryHistory } from '../savedSummaries';
import { SummaryHistoryScreen } from '../SummaryHistoryScreen';

// A Duo right rail: the route lane is 382pt and the 84pt rail strip follows it.
const viewport = { x: 0, y: 0, width: 466, height: 678 };
const railFrame: NavigationContentFrame = {
  side: 'right',
  windowFrame: viewport,
  viewportFrame: viewport,
  availableContentFrame: { ...viewport, width: 382 },
  reservedRegions: [
    {
      kind: 'occlusion',
      id: 'system-edge',
      frame: { ...viewport, x: 382, width: 84, height: 90 },
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      isActive: true,
    },
  ],
  navigationFrame: { x: 406, y: 90, width: 48, height: 270 },
};
// The same window without the rail: the route lane is the whole viewport.
const fullFrame: NavigationContentFrame = {
  side: 'bottom',
  windowFrame: viewport,
  viewportFrame: viewport,
  availableContentFrame: viewport,
  reservedRegions: [],
  navigationFrame: { x: 0, y: 630, width: 466, height: 48 },
};

const history: SymptomSummaryHistory = {
  list: jest.fn().mockResolvedValue([]),
  read: jest.fn().mockResolvedValue(null),
};

function page(frame: NavigationContentFrame) {
  return (
    <NavigationContentFrameContext.Provider value={frame}>
      <SummaryHistoryScreen history={history} onRestore={jest.fn()} />
    </NavigationContentFrameContext.Provider>
  );
}

test('summary history moves its indicator to the outer edge only while the 84pt rail frame is present', async () => {
  const view = await render(page(railFrame));
  const scroll = () => screen.getByTestId('summary-history-screen');
  const measure = (width: number) =>
    fireEvent(screen.getByTestId('summary-history-screen-host'), 'layout', {
      nativeEvent: { layout: { width, height: 600 } },
    });

  await measure(382);
  expect(StyleSheet.flatten(scroll().props.style).marginRight).toBe(-84);
  // The rail width returns as content padding after the 24pt trailing gutter.
  expect(
    StyleSheet.flatten(scroll().props.contentContainerStyle),
  ).toMatchObject({ paddingRight: 24 + 84 });
  expect(scroll().props.automaticallyAdjustsScrollIndicatorInsets).toBe(false);
  expect(scroll().props.scrollIndicatorInsets.right).toBe(0);
  expect(scroll().props.scrollIndicatorInsets.top).toBeGreaterThanOrEqual(90);

  // Folding the rail away changes only the frame; the scroll keeps a local edge.
  await view.rerender(page(fullFrame));
  await measure(466);
  expect(StyleSheet.flatten(scroll().props.style).marginRight).toBeUndefined();
  expect(
    StyleSheet.flatten(scroll().props.contentContainerStyle).paddingRight,
  ).not.toBe(24 + 84);
  expect(scroll().props.scrollIndicatorInsets).toBeUndefined();

  // The rail coming back restores the outer-edge indicator.
  await view.rerender(page(railFrame));
  await measure(382);
  expect(StyleSheet.flatten(scroll().props.style).marginRight).toBe(-84);
});
