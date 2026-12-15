import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/localStorage';
import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { openLocalStorage } from '../../storage/secureDatabase';
import { OverviewMetricSelectionRoute } from './OverviewMetricSelectionRoute';
import {
  loadOverviewWidgetSelection,
  saveOverviewMetricSelection,
} from './metricSelection';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  useNavigationRouteScrollSuspension: () => undefined,
}));

test('the editor disables Save when blood pressure is the only metric (AC-S3)', async () => {
  await withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async fixture => {
      const records = createRecordRepository(fixture.database);
      jest.mocked(openLocalStorage).mockResolvedValue(records);
      await saveOverviewMetricSelection(records, ['sleep', 'bloodPressure']);
      const before = await loadOverviewWidgetSelection(records);
      const onBack = jest.fn(async () => true);
      await render(
        <OverviewMetricSelectionRoute
          actions={{
            route: { key: 'synthetic-edit', name: 'overview-metric-selection' },
            onBack,
            onHome: jest.fn(async () => false),
            push: jest.fn(() => null),
            replace: jest.fn(() => null),
            registerLeaveState: jest.fn(() => () => {}),
          }}
        />,
      );
      const choice = (id: string) =>
        screen.getByTestId('overview-metric-selection-' + id);
      await screen.findByTestId('overview-metric-selection-bloodPressure');
      expect(choice('bloodPressure')).toBeChecked();
      const save = () => screen.getByTestId('overview-metric-selection-save');
      expect(save()).toBeEnabled();

      await fireEvent.press(choice('sleep'));
      expect(choice('sleep')).not.toBeChecked();
      expect(save()).toBeDisabled();
      await fireEvent.press(save());
      expect(onBack).not.toHaveBeenCalled();
      expect(await loadOverviewWidgetSelection(records)).toEqual(before);

      await fireEvent.press(choice('steps'));
      expect(save()).toBeEnabled();
    },
  );
});
