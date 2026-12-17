import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import {
  act,
  fireEvent,
  screen,
  within,
  waitFor,
} from '@testing-library/react-native';
import { NavigationContext } from '@react-navigation/native';
import { useLayoutEffect, type ContextType } from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import {
  NavigationGeometryProvider,
  useNavigationGeometry,
} from '../../navigation/NavigationGeometryProvider';
import type { NavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

const chart = 'health-records-workout-heart-rate-chart';
const hidden = { includeHiddenElements: true };

function GeometryWitness({
  saw,
}: {
  saw: (reading: NavigationGeometrySnapshot | null) => void;
}) {
  const geometry = useNavigationGeometry();
  useLayoutEffect(() => saw(geometry), [geometry, saw]);
  return null;
}

test.each([
  'app state only',
  'same geometry',
  'changed geometry',
  'changed window',
] as const)(
  'a selected workout chart callout distinguishes %s after an ordinary app switch',
  async delivery => {
    const app = captureDisplayTransitions();
    const original = {
      window: Dimensions.get('window'),
      screen: Dimensions.get('screen'),
    };
    const lane = await setup();
    const measure = mockMeasureInWindow(function (
      this: { props: { testID?: string } },
      response,
    ) {
      if (this.props.testID === `${chart}-plot-anchor`)
        response(20, 220, 300, 200);
      else response(0, 0, 390, 680);
    });
    const size = { width: 390, height: 680, scale: 3, fontScale: 1 };
    await act(async () => Dimensions.set({ window: size, screen: size }));
    let view: Awaited<ReturnType<typeof renderWithRootSafeArea>> | undefined;
    try {
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
        const native = request as typeof request & {
          recordsMonthChart: { timeZone: string };
        };
        const timeZone = native.recordsMonthChart.timeZone;
        const first = Date.parse(native.fromInclusive) + 10_000;
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(new Date(first));
        const part = (type: string) =>
          parts.find(item => item.type === type)?.value;
        const date = [part('year'), part('month'), part('day')].join('-');
        return {
          ...resultFor(native),
          mean: 120.99,
          timeZone,
          days: [
            { date, sampleCount: 5, minimum: 60, mean: 120.99, maximum: 180 },
          ],
        };
      });
      const loader: HealthObservationPageLoader = Object.assign(
        jest.fn(async () => ({ records: [], nextCursor: null })),
        { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
      );
      const normalizedReading = jest.fn();
      let focused = true;
      const blur = new Set<() => void>();
      const navigation = {
        isFocused: () => focused,
        addListener: (event: string, listener: () => void) => {
          if (event === 'blur') blur.add(listener);
          return () => {
            blur.delete(listener);
          };
        },
      } as unknown as NonNullable<ContextType<typeof NavigationContext>>;
      view = await renderWithRootSafeArea(
        <NavigationContext.Provider value={navigation}>
          <NavigationGeometryProvider>
            <GeometryWitness saw={normalizedReading} />
            <HealthRecordsLibraryScreen
              loadObservations={loader}
              onBack={jest.fn()}
              onOpenHealthImport={jest.fn()}
              onOpenDetail={jest.fn()}
            />
          </NavigationGeometryProvider>
        </NavigationContext.Provider>,
      );
      const sensor = screen.getByTestId(
        'navigation-window-geometry-sensor',
        hidden,
      );
      const geometry = {
        windowBounds: { x: 0, y: 0, width: 390, height: 680 },
        viewportBounds: { x: 0, y: 0, width: 390, height: 680 },
        safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
        reservedRegionsSupported: true,
        reservedRegions: [],
        hasHinge: false,
      };
      await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
      const initialReading = normalizedReading.mock.lastCall?.[0];
      expect(initialReading?.viewportBounds).toEqual(geometry.viewportBounds);
      await fireEvent.press(
        screen.getByTestId('health-record-filter-workouts'),
      );
      await waitFor(() =>
        expect(
          screen.getByLabelText(
            /건강 앱이 운동에 연결한 최근 한 달 심박수, 120 BPM/,
          ),
        ).toBeVisible(),
      );
      await fireEvent(
        screen.getByTestId('health-records-workout-month-heart-rate'),
        'layout',
        {
          nativeEvent: { layout: { width: 300 } },
        },
      );
      const plot = screen.getByTestId(`${chart}-plot`);
      const mark = within(screen.getByTestId(chart)).getAllByTestId(
        'chart-range-bucket',
        hidden,
      )[0]!;
      const callout = () =>
        screen.queryByTestId(`${chart}-plot-tooltip`, hidden);
      await fireEvent.press(mark);
      const before = callout()!;
      expect(before).toHaveTextContent(
        /최저 60 BPM, 최고 180 BPM, 평균 120 BPM/,
      );
      await fireEvent(before, 'layout', {
        nativeEvent: { layout: { width: 240, height: 40 } },
      });
      expect(StyleSheet.flatten(before.props.style)).toMatchObject({
        opacity: 1,
      });
      const beforeRect = StyleSheet.flatten(before.props.style);
      const beforeLabel = plot.props.accessibilityLabel;
      for (const phase of ['inactive', 'background', 'active'] as const) {
        await act(() => app.move(phase));
        expect(callout()).toBe(before);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      }
      if (delivery !== 'app state only') {
        await fireEvent(sensor, 'geometryChange', {
          nativeEvent: {
            ...geometry,
            windowBounds: {
              ...geometry.windowBounds,
              ...(delivery === 'changed window' ? { width: 400 } : {}),
            },
            viewportBounds: {
              ...geometry.viewportBounds,
              ...(delivery === 'changed geometry' ? { x: 20, width: 370 } : {}),
            },
            safeAreaInsets: { ...geometry.safeAreaInsets },
            reservedRegions: [],
          },
        });
      }
      const finalReading = normalizedReading.mock.lastCall?.[0];
      if (delivery === 'same geometry') {
        expect(finalReading).not.toBe(initialReading);
        expect(finalReading).toEqual(initialReading);
      } else if (delivery === 'changed geometry') {
        expect(finalReading?.viewportBounds).toMatchObject({
          x: 20,
          width: 370,
        });
        expect(finalReading?.viewportBounds).not.toEqual(
          initialReading?.viewportBounds,
        );
      } else if (delivery === 'changed window') {
        expect(finalReading?.windowBounds).toMatchObject({ width: 400 });
        expect(finalReading?.windowBounds).not.toEqual(
          initialReading?.windowBounds,
        );
        expect(finalReading?.viewportBounds).toEqual(
          initialReading?.viewportBounds,
        );
      } else {
        expect(finalReading).toBe(initialReading);
      }
      expect(screen.getByTestId(`${chart}-plot`)).toBe(plot);
      expect(plot.props.accessibilityLabel).toBe(beforeLabel);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      if (delivery === 'changed geometry' || delivery === 'changed window') {
        expect(callout()).toBeNull();
      } else {
        expect(Boolean(callout())).toBe(true);
        expect(callout()).toBe(before);
        expect(StyleSheet.flatten(before.props.style)).toEqual(beforeRect);
        if (delivery === 'same geometry') {
          expect(blur.size).toBeGreaterThan(0);
          await act(() => {
            focused = false;
            blur.forEach(listener => listener());
          });
        } else await fireEvent.press(mark);
        expect(callout()).toBeNull();
      }
    } finally {
      await view?.unmount();
      measure.mockRestore();
      app.restore();
      await act(async () => Dimensions.set(original));
      await lane.close();
    }
  },
);
