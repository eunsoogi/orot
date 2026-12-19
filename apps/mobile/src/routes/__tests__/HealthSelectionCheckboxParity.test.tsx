import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { appColors, resolveAppColors } from '../../layout/appColors';
import { RecordSyncFeatureList } from '../../onboarding/RecordSyncFeatureList';
import { SettingsRecentSyncRow } from '../SettingsRecentSyncRow';
import { OverviewMetricSelectionEditor } from '../overview/OverviewMetricSelectionEditor';
import { overviewMetricTitle } from '../overview/OverviewMetricCard';

function glyph(row: ReturnType<typeof screen.getByRole>) {
  const symbols = row.queryAll(
    node => typeof node.props.symbolName === 'string',
  );
  expect(symbols).toHaveLength(1);
  return symbols[0]!.props;
}

test('uses the same compact accent checkboxes for Sync, metrics and onboarding at larger text size', async () => {
  expect(resolveAppColors('light').primary).toBe(appColors.primary);
  expect(resolveAppColors('dark').primary).toBe(appColors.primary);
  const window = Dimensions.get('window');
  const onToggleMetric = jest.fn();
  const onMoveMetric = jest.fn();
  const onSave = jest.fn();
  const onSelectSleep = jest.fn();
  const onSelectBodyMass = jest.fn();
  const onToggleFeature = jest.fn();

  const controls = (saving: boolean) => (
    <>
      <SettingsRecentSyncRow
        id="settings-reference-sleep"
        title="수면 동기화"
        state="complete"
        selection={{
          id: 'sync-sleep-checkbox',
          checked: true,
          disabled: saving,
          onPress: onSelectSleep,
        }}
      />
      <SettingsRecentSyncRow
        id="settings-reference-body-mass"
        title="체중 동기화"
        state="disabled"
        selection={{
          id: 'sync-body-mass-checkbox',
          checked: false,
          disabled: saving,
          onPress: onSelectBodyMass,
        }}
      />
      <OverviewMetricSelectionEditor
        canSave
        onCancel={jest.fn()}
        onMove={onMoveMetric}
        onSave={onSave}
        onToggle={onToggleMetric}
        saveError={false}
        saving={saving}
        selection={['sleep', 'heartRate']}
        title={overviewMetricTitle}
      />
      <RecordSyncFeatureList
        disabled={saving}
        features={['sleep', 'bodyMass']}
        onToggle={onToggleFeature}
        selected={new Set(['sleep'])}
      />
    </>
  );

  try {
    await act(async () =>
      Dimensions.set({ window: { ...window, fontScale: 2 } }),
    );
    const view = await render(controls(false));
    const checked = [
      screen.getByTestId('sync-sleep-checkbox'),
      screen.getByTestId('overview-metric-selection-sleep'),
      screen.getByTestId('onboarding-sync-feature-sleep'),
    ];
    const unchecked = [
      screen.getByTestId('sync-body-mass-checkbox'),
      screen.getByTestId('overview-metric-selection-bodyMass'),
      screen.getByTestId('onboarding-sync-feature-bodyMass'),
    ];
    for (const [rows, value] of [
      [checked, true],
      [unchecked, false],
    ] as const) {
      for (const row of rows) {
        expect(row).toHaveProp('accessibilityRole', 'checkbox');
        expect(row).toHaveProp('accessibilityState', {
          checked: value,
          disabled: false,
        });
        expect(glyph(row)).toMatchObject({
          symbolName: value ? 'checkmark.square.fill' : 'square',
          tintColor: appColors.primary,
          pointSize: 18,
        });
        expect(
          StyleSheet.flatten(row.props.style).minHeight,
        ).toBeGreaterThanOrEqual(44);
      }
    }
    const metricLabel = within(checked[1]!).getByText('수면');
    expect(metricLabel).toBeVisible();
    expect(metricLabel.props.allowFontScaling).not.toBe(false);
    await fireEvent.press(checked[1]!);
    expect(onToggleMetric).toHaveBeenCalledWith('sleep');
    await fireEvent.press(unchecked[0]!);
    expect(onSelectBodyMass).toHaveBeenCalledTimes(1);
    await fireEvent.press(checked[2]!);
    expect(onToggleFeature).toHaveBeenCalledWith('sleep');

    await fireEvent.press(screen.getByTestId('overview-metric-selection-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await view.rerender(controls(true));
    const disabled = screen.getByTestId('overview-metric-selection-sleep');
    expect(disabled).toBeDisabled();
    expect(disabled).toBeChecked();
    expect(
      screen.getByTestId('overview-metric-selection-indicator-sleep'),
    ).toHaveStyle({ opacity: 0.45 });
    expect(screen.getByTestId('sync-sleep-checkbox')).toBeDisabled();
    expect(screen.getByTestId('onboarding-sync-feature-sleep')).toBeDisabled();
    expect(glyph(disabled)).toMatchObject({
      symbolName: 'checkmark.square.fill',
      tintColor: appColors.primary,
    });
    await fireEvent.press(disabled);
    await fireEvent.press(screen.getByTestId('sync-sleep-checkbox'));
    await fireEvent.press(screen.getByTestId('onboarding-sync-feature-sleep'));
    await fireEvent(
      screen.getByTestId('overview-metric-reorder-sleep'),
      'accessibilityAction',
      {
        nativeEvent: { actionName: 'increment' },
      },
    );
    expect(onToggleMetric).toHaveBeenCalledTimes(1);
    expect(onSelectSleep).not.toHaveBeenCalled();
    expect(onToggleFeature).toHaveBeenCalledTimes(1);
    expect(onMoveMetric).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('overview-metric-selection-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => Dimensions.set({ window }));
  }
});
