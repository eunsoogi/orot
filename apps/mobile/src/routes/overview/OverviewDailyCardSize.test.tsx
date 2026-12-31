import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import { savedDailyOverviewReport } from './testSupport/savedDailyOverviewReport';

const frame = (width: number) => ({ x: 0, y: 0, width, height: 800 });
const card = () => screen.getByTestId('overview-artifact-daily-report');

// Exercise fast settlement independently of wall-clock host speed.
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test.each([
  [362, 184],
  [824, 222],
])(
  'Daily keeps one borderless panel and its adaptive height floor in a %ipt lane',
  async (width, height) => {
    const widget = (read: OverviewDailyReportState, busy = false) => (
      <NavigationContentFrameContext.Provider
        value={{
          windowFrame: frame(920),
          viewportFrame: frame(width),
          reservedRegions: [],
          side: 'bottom',
          navigationFrame: null,
          availableContentFrame: frame(width),
        }}
      >
        <OverviewRetainedDailyWidget
          read={read}
          busy={busy}
          disabled={false}
          regeneration={() => true}
          onCreate={jest.fn()}
          dailyReportSources={undefined}
          canAct={() => true}
          invalidate={jest.fn()}
        />
      </NavigationContentFrameContext.Provider>
    );
    const view = await render(widget({ status: 'empty' }));
    const initial = card();
    expect(StyleSheet.flatten(initial.props.style).minHeight).toBe(height);
    const initialStyle = StyleSheet.flatten(initial.props.style);
    expect(initialStyle.borderWidth).toBe(0);
    for (const [read, busy] of [
      [{ status: 'loading' }, false],
      [{ status: 'empty' }, true],
      [{ status: 'error', failure: 'generation' }, false],
      [{ status: 'error' }, true],
      [{ status: 'error' }, false],
      [{ status: 'saved', value: savedDailyOverviewReport }, false],
    ] satisfies readonly (readonly [OverviewDailyReportState, boolean])[]) {
      await view.rerender(widget(read, busy));
      expect(card()).toBe(initial);
      const size = StyleSheet.flatten(card().props.style);
      expect(size.borderWidth).toBe(0);
      expect(size.backgroundColor).toEqual(initialStyle.backgroundColor);
      expect(size.borderRadius).toEqual(initialStyle.borderRadius);
      expect(size.padding).toEqual(initialStyle.padding);
      expect(size.minHeight).toBe(height);
      expect(size.height).toBeUndefined();
      expect(size.maxHeight).toBeUndefined();
      if (read.status === 'error' && busy) {
        expect(screen.getByRole('alert')).toHaveTextContent(
          '저장한 일일 보고서를 불러오지 못했어요.',
        );
        expect(
          screen.queryByText('오늘의 건강 기록을 분석하고 있어요.'),
        ).toBeNull();
      }
      if (busy) {
        const progress = screen.getByTestId(
          'overview-artifact-daily-report-create-progress',
          { includeHiddenElements: true },
        );
        const capsule = StyleSheet.flatten(progress.parent?.props.style);
        expect(capsule?.backgroundColor).toBeDefined();
        expect(capsule?.backgroundColor).not.toEqual(size.backgroundColor);
        expect(capsule?.borderWidth).toBeGreaterThan(0);
      }
    }
  },
);
