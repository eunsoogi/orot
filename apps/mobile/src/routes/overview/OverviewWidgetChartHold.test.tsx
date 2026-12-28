import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ChartPlot } from '../../ui/charts/ChartPlot';
import { rangeData } from '../../ui/charts/testSupport/bloodPressureRangeFixture';
import { OverviewWidgetLongPressSurface } from './OverviewWidgetLongPressSurface';
import { installOverviewGestureClock } from './testSupport/installOverviewWidgetViewport';

// Keep the real SVG point selection and shared chart suppression mounted. The
// native event bridge is synthetic here; the UIKit journey separately proves
// that a user gesture reaches this boundary.
test.each(['end', 'cancel'] as const)(
  'a held chart does not select a sample on %s and a later ordinary tap still works',
  async terminal => {
    const clock = installOverviewGestureClock();
    const drag = jest.fn(() => true);
    const view = await render(
      <OverviewWidgetLongPressSurface
        enabled
        onDrag={drag}
        testID="actual-chart-gesture"
      >
        <ChartPlot
          data={rangeData(128, 82)}
          width={320}
          height={176}
          kind="range"
          title="최근 날짜별 기록"
          compact
          hideDetails
          barTooltip
          testID="pressure"
        />
      </OverviewWidgetLongPressSurface>,
    );
    const plot = () => screen.getByTestId('pressure-plot');
    const marks = () =>
      screen.getAllByTestId('chart-range-bucket', {
        includeHiddenElements: true,
      });
    const gesture = (phase: 'begin' | 'end' | 'cancel') =>
      act(async () =>
        screen.getByTestId('actual-chart-gesture').props.onWidgetLongPress({
          nativeEvent: {
            phase,
            sequence: 1,
            x: 80,
            y: 60,
            localX: 80,
            localY: 60,
          },
        }),
      );
    try {
      await fireEvent.press(marks()[0]!);
      expect(plot().props.accessibilityLabel).toContain(
        '12월 10일, 수축기 평균 125',
      );
      const beforeHold = plot().props.accessibilityLabel;
      await gesture('begin');
      await fireEvent.press(marks()[1]!);
      expect(plot().props.accessibilityLabel).toBe(beforeHold);
      await gesture(terminal);
      // A late chart press from that very same UIKit touch must stay suppressed.
      await fireEvent.press(marks()[1]!);
      expect(plot().props.accessibilityLabel).toBe(beforeHold);
      await clock.tick(0);
      await fireEvent.press(marks()[1]!);
      expect(plot().props.accessibilityLabel).toContain(
        '12월 12일, 수축기 평균 128',
      );
      expect(drag.mock.calls).toHaveLength(2);
    } finally {
      await view.unmount();
      clock.restore();
    }
  },
);
