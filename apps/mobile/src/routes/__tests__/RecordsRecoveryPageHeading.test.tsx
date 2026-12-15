import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { NavigationRouteActions } from '../../navigation/NavigationRouteAdapter';
import { t } from '../../i18n';
import { expectSharedPageHeading } from '../../layout/testSupport/pageHeadingTestSupport';
import { SavedMemoryBrowser } from '../../memory/SavedMemoryBrowser';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { HealthRecordsRoute } from '../HealthRecordsRoute';

test('a health record detail without a selection recovers on the Settings page title', async () => {
  const onBack = jest.fn(async () => true);
  await render(
    <HealthRecordsRoute
      actions={
        { onBack } as unknown as NavigationRouteActions<AppNavigationRoute>
      }
      loadObservations={jest.fn()}
      loadMedicationData={jest.fn()}
      onSelectionChange={jest.fn()}
      route="health-records-detail"
      selection={null}
    />,
  );
  expectSharedPageHeading(
    screen.getByTestId('route-load-error-title'),
    t('healthRecords.title'),
  );
  await fireEvent.press(screen.getByTestId('route-load-retry'));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test.each([
  [320, 0, 20],
  [393, 20, undefined],
])(
  'a %ipt library keeps the title gutter while rows use the lane',
  async (width, laneGutter, titleGutter) => {
    jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width, height: 800, scale: 3, fontScale: 1 });
    await render(<SavedMemoryBrowser load={async () => []} />);
    const title = screen.getByTestId('saved-memory-title');
    expectSharedPageHeading(title, t('savedMemory.title'));
    // Narrow lanes keep full-width rows; only the title keeps the gutter once.
    expect(screen.getByTestId('saved-memory-browser')).toHaveStyle({
      paddingHorizontal: laneGutter,
      paddingTop: 24,
    });
    expect(StyleSheet.flatten(title.props.style).paddingHorizontal).toBe(
      titleGutter,
    );
  },
);
