import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import { savedDailyOverviewReport } from './testSupport/savedDailyOverviewReport';

const frame = (width: number) => ({ x: 0, y: 0, width, height: 800 });
const card = () => screen.getByTestId('overview-artifact-daily-report');

test.each([
  [362, 184],
  [824, 222],
])(
  'Daily keeps one adaptive height floor for a %ipt lane throughout generation',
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
    for (const busy of [true, false]) {
      await view.rerender(
        busy
          ? widget({ status: 'empty' }, true)
          : widget({ status: 'saved', value: savedDailyOverviewReport }),
      );
      expect(card()).toBe(initial);
      const size = StyleSheet.flatten(card().props.style);
      expect(size.minHeight).toBe(height);
      expect(size.height).toBeUndefined();
      expect(size.maxHeight).toBeUndefined();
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
