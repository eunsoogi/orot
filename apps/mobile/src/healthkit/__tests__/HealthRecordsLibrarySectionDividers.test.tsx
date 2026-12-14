import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { appSpacing } from '../../layout/appSpacing';
import { settingsListColors } from '../../routes/settingsListColors';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import { healthRecordCategories } from '../healthRecordsLibraryModel';

test('the All list places the Settings hairline only between equally spaced sections', async () => {
  const now = new Date().toISOString();
  const load = jest.fn(async () => ({
    records: [
      healthObservation('divider-heart', 'heart_rate', now),
      healthObservation('divider-mass', 'body_mass', now),
      healthObservation('divider-steps', 'step_count', now),
    ],
    nextCursor: null,
  }));
  const view = await render(
    <HealthRecordsLibraryScreen
      loadObservations={load}
      onBack={jest.fn()}
      onOpenHealthImport={jest.fn()}
      onOpenDetail={jest.fn()}
    />,
  );
  const dividers = () =>
    screen.queryAllByTestId('health-record-category-divider', {
      includeHiddenElements: true,
    });
  try {
    expect(dividers()).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('health-record-filter-all'));
    expect(
      await screen.findByTestId('health-record-chart-heart_rate'),
    ).toBeVisible();
    const lines = dividers();
    expect(lines).toHaveLength(healthRecordCategories().length - 1);
    for (const line of [
      lines[0]!,
      lines[Math.floor(lines.length / 2)]!,
      lines.at(-1)!,
    ]) {
      expect(StyleSheet.flatten(line.props.style)).toEqual({
        backgroundColor: settingsListColors.separator,
        height: StyleSheet.hairlineWidth,
        marginVertical: appSpacing.sm,
      });
      expect(line.props.pointerEvents).toBe('none');
    }
    await fireEvent.press(
      screen.getByTestId('health-record-filter-heart_rate'),
    );
    expect(dividers()).toHaveLength(0);
    expect(
      await screen.findByTestId('health-record-chart-heart_rate'),
    ).toBeVisible();
  } finally {
    await view.unmount();
  }
});
