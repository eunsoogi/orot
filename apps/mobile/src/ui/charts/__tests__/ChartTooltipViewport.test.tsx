import { fireEvent, render, screen } from '@testing-library/react-native';
import { MeasuredInsetsFixture } from '../../../../test-support/measuredLayoutFixture';
import type { NavigationGeometryInsets } from '../../../navigation/navigationGeometryContracts';
import { StyleSheet } from 'react-native';
import { NavigationContentFrameContext } from '../../../navigation/navigationContentFrame';
import { NavigationOcclusionContext } from '../../../navigation/useNavigationContentInset';
import { resolveNavigationOcclusion } from '../../../navigation/navigationLayout';
import { ChartPlot } from '../ChartPlot';
import { ChartTooltipHost } from '../ChartTooltipHost';
import { installChartBarTooltipTestMeasurements } from '../testSupport/chartBarTooltipFixture';
import type { ChartData } from '../types';

const measure = installChartBarTooltipTestMeasurements();
const clear = { left: 0, right: 0, top: 0, bottom: 0 };
const box = { x: 0, y: 0, width: 390, height: 680 };
const sample: ChartData = {
  metric: 'heartRate',
  coverage: { requested: 'week', displayed: 'partial', status: 'partial' },
  series: [
    {
      id: 'heartRate',
      label: '심박수',
      style: 'primary',
      unit: 'count/min',
      points: [
        {
          x: '2035-01-02',
          value: 70,
          source: 'synthetic',
          range: { minimum: 60, maximum: 100, samples: 3 },
        },
      ],
    },
  ],
};
type ViewportOptions = {
  frame: 'measured' | 'pending' | 'absent';
  clearance?: number;
  safe?: Partial<NavigationGeometryInsets>;
};

function chart({ frame, clearance = 32, safe }: ViewportOptions) {
  const insets = { ...clear, ...safe };
  const content =
    frame === 'absent'
      ? null
      : {
          windowFrame: { ...box },
          viewportFrame: { ...box },
          availableContentFrame: { ...box },
          side: 'bottom' as const,
          reservedRegions: [],
          navigationFrame:
            frame === 'measured' ? { ...box, y: 650, height: 30 } : null,
        };
  const occlusion = resolveNavigationOcclusion({
    placement: 'bottom',
    reservedRightWidth: 0,
    systemBottomInset: 0,
    measuredBottomActionOcclusion: clearance,
    systemInsets: insets,
  });
  return (
    <MeasuredInsetsFixture value={insets}>
      <NavigationContentFrameContext.Provider value={content}>
        <NavigationOcclusionContext.Provider value={occlusion}>
          <ChartTooltipHost testID="chart-host">
            <ChartPlot
              data={sample}
              width={160}
              height={112}
              title="심박수"
              kind="range"
              hideDetails
              barTooltip
              testID="chart"
            />
          </ChartTooltipHost>
        </NavigationOcclusionContext.Provider>
      </NavigationContentFrameContext.Provider>
    </MeasuredInsetsFixture>
  );
}

const hidden = { includeHiddenElements: true };
const callout = () => screen.queryByTestId('chart-plot-tooltip', hidden);
async function showCallout() {
  await fireEvent.press(screen.getByTestId('chart-range-bucket', hidden));
  const shown = screen.getByTestId('chart-plot-tooltip', hidden);
  await fireEvent(shown, 'layout', {
    nativeEvent: { layout: { width: 240, height: 40 } },
  });
  expect(StyleSheet.flatten(shown.props.style)).toMatchObject({ opacity: 1 });
  return shown;
}

type ViewportCase = {
  label: string;
  initial: ViewportOptions;
  update: Partial<ViewportOptions>;
  retains: boolean;
};
const cases: ViewportCase[] = [
  {
    label: 'effective bottom action clearance with equal frame',
    initial: { frame: 'pending' },
    update: { clearance: 170 },
    retains: false,
  },
  {
    label: 'shadowed bottom action clearance with a measured bottom bar',
    initial: { frame: 'measured' },
    update: { clearance: 170 },
    retains: true,
  },
  {
    label: 'fallback top inset without a resolved frame',
    initial: { frame: 'absent' },
    update: { safe: { top: 620 } },
    retains: false,
  },
  {
    label: 'fallback left inset without a resolved frame',
    initial: { frame: 'absent' },
    update: { safe: { left: 300 } },
    retains: false,
  },
  {
    label: 'fallback right inset without a resolved frame',
    initial: { frame: 'absent' },
    update: { safe: { right: 350 } },
    retains: false,
  },
  {
    label: 'shadowed safe insets with a resolved content frame',
    initial: { frame: 'pending' },
    update: { safe: { top: 620, left: 20, right: 50 } },
    retains: true,
  },
  {
    label: 'safe bottom inset excluded from the fallback route',
    initial: { frame: 'absent' },
    update: { safe: { bottom: 170 } },
    retains: true,
  },
];

test.each(cases)(
  'updates chart callout ownership for $label',
  async ({ initial, update, retains }) => {
    measure.setPlotY(520);
    const view = await render(chart(initial));
    const selected = await showCallout();
    const original = StyleSheet.flatten(selected.props.style);
    await view.rerender(chart({ ...initial, ...update }));
    if (retains) {
      expect(callout()).toBe(selected);
      expect(StyleSheet.flatten(selected.props.style)).toEqual(original);
    } else expect(callout()).toBeNull();

    await view.rerender(chart(initial));
    if (retains) expect(callout()).toBe(selected);
    else {
      expect(callout()).toBeNull();
      expect(await showCallout()).not.toBe(selected);
    }
    await fireEvent(screen.getByTestId('chart-host'), 'touchMove');
    expect(callout()).toBeNull();
  },
);
