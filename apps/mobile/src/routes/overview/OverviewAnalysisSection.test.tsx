import { fireEvent, render } from '@testing-library/react-native';
import { View } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import { OverviewAnalysisSection } from './OverviewAnalysisSection';

const widgets = ['possibilities', 'health-summary'] as const;
const reports = { possibilities: undefined, 'health-summary': undefined };
const dimensions = { width: 740, height: 650, scale: 3, fontScale: 1 };

afterEach(() => jest.restoreAllMocks());

test('uses the measured content lane, not the window, and reflows without hiding either entry', async () => {
  const window = jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue(dimensions);
  const section = (
    <OverviewAnalysisSection
      daily={<View />}
      widgets={widgets}
      reports={reports}
    />
  );
  const view = await render(section);
  const launchers = () => view.getByTestId('overview-report-launchers');
  const expectDirection = (direction: 'column' | 'row') => {
    expect(launchers()).toHaveStyle({
      flexDirection: direction,
      gap: appSpacing.md,
    });
    expect(view.getByTestId('overview-disease-widget-slot')).toBeOnTheScreen();
    expect(view.getByTestId('overview-summary-widget-slot')).toBeOnTheScreen();
  };
  const measure = (width: number) =>
    fireEvent(launchers(), 'layout', {
      nativeEvent: { layout: { width, height: 200, x: 0, y: 0 } },
    });

  expectDirection('column'); // Before the first measurement.
  expect(view.getByTestId('overview-analysis-section')).toHaveStyle({
    gap: appSpacing.sm,
  });
  expect(launchers()).toHaveStyle({ marginTop: appSpacing.xs });
  await measure(390);
  expectDirection('column'); // Large window, narrow lane beside a rail.
  await measure(599);
  expectDirection('column');
  await measure(669);
  expectDirection('row');

  window.mockReturnValue({ ...dimensions, width: 393 });
  await view.rerender(
    <OverviewAnalysisSection widgets={widgets} reports={reports} />,
  );
  expectDirection('column'); // Fold before a new layout event.
  expect(launchers()).not.toHaveStyle({ marginTop: appSpacing.xs });
  await measure(353);
  window.mockReturnValue({ ...dimensions, fontScale: 3.12 });
  await view.rerender(
    <OverviewAnalysisSection widgets={widgets} reports={reports} />,
  );
  await measure(669);
  expectDirection('column'); // Unfolded, with maximum accessible text.
});
