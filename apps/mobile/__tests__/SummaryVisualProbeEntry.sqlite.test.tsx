import '../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { AppRegistry, NativeModules } from 'react-native';
import { evidenceVisualRecords } from '../e2e/evidenceVisualFixtures';
import { openSyntheticSummaryFixture } from '../e2e/summaryVisualFixtures';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';
import { withMigratedDatabase } from '../test-support/withMigratedDatabase';

jest.mock('@op-engineering/op-sqlite', () => ({}));
jest.mock('react-native-get-random-values', () => ({}));
jest.mock('../src/storage/secureDatabase', () => ({
  ...jest.requireActual('../src/storage/secureDatabase'),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const openDatabase = jest.mocked(openLocalAgentMemoryDatabase);
const previousMock = NativeModules.OrotAppleModelMock;
const register = jest.spyOn(AppRegistry, 'registerComponent');
// The UI tests launch this entry. Only the native bridges are replaced here.
require('../e2e/summaryVisualProbeEntry');
const Probe = register.mock.calls.at(-1)![1]();
register.mockRestore();

beforeEach(() => {
  NativeModules.OrotAppleModelMock = { configure: async () => undefined };
});
afterEach(() => {
  NativeModules.OrotAppleModelMock = previousMock;
});

test('the seeded summary is listed as readable, with no unknown lineage or closed period', async () => {
  await withMigratedDatabase(async ({ database }) => {
    openDatabase.mockResolvedValue(database);
    const fixture = await openSyntheticSummaryFixture();
    await fixture.save();
    // Exact equality: `inputLineage` or `unavailableReason` would disable the row.
    expect(await fixture.history.list()).toEqual([
      {
        id: 'synthetic-summary-appearance',
        createdAt: '2035-01-01T00:00:00Z',
        modelName: '합성 요약 모델',
      },
    ]);
  });
});

test('the probe saves the summary, then opens it from the list', async () => {
  await withMigratedDatabase(async ({ database }) => {
    openDatabase.mockResolvedValue(database);
    const view = await render(<Probe />);
    await fireEvent.press(await screen.findByTestId('summary-visual-save'));
    expect(
      await screen.findByTestId('summary-visual-save-saved'),
    ).toBeVisible();
    await fireEvent.press(screen.getByTestId('summary-visual-open'));
    const row = await screen.findByRole('button', { name: /합성 요약 모델/u });
    expect(row).toBeEnabled();
    await fireEvent.press(row);
    expect(await screen.findByTestId('symptom-summary-saved')).toBeVisible();
    // The answer text fades in, so its first frame is mounted but transparent.
    expect(
      screen.getByText('합성 체중 기록은 70.5 kg이에요.'),
    ).toBeOnTheScreen();
    await view.unmount();
  });
});

test('a failed setup or save shows the label that ends the UI test wait', async () => {
  openDatabase.mockRejectedValueOnce(new Error('Synthetic open failure'));
  const failedSetup = await render(<Probe />);
  expect(
    await screen.findByTestId('summary-visual-fixture-state'),
  ).toHaveTextContent('Synthetic summary setup failed');
  await failedSetup.unmount();

  await withMigratedDatabase(async ({ database }) => {
    openDatabase.mockResolvedValue(database);
    const view = await render(<Probe />);
    const save = await screen.findByTestId('summary-visual-save');
    // The cited record is gone, so the real storage refuses the save.
    await createRecordRepository(database).delete(
      'health_observation',
      evidenceVisualRecords.measurement.record.id,
    );
    await fireEvent.press(save);
    expect(
      await screen.findByTestId('summary-visual-fixture-state'),
    ).toHaveTextContent('Synthetic summary save failed');
    await view.unmount();
  });
});
