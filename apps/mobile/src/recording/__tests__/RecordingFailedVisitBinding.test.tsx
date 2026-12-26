import '../testSupport/mockRecordingBridge';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { t } from '../../i18n';
import { selectAutomaticRecordingVisit } from '../automaticRecordingVisit';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import RecordingScreen from '../RecordingScreen';
import {
  completed,
  createService,
  savedSource,
} from '../recordingScreenSupport';

jest.mock('../automaticRecordingVisit', () => ({
  selectAutomaticRecordingVisit: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
// Jest's lightweight transformer leaves dynamic import to the VM, which is
// unavailable here. Keep the real binder and inject only its storage port.
jest.mock('../bindAutomaticRecordingVisit', () => {
  const actual = jest.requireActual<
    typeof import('../bindAutomaticRecordingVisit')
  >('../bindAutomaticRecordingVisit');
  const { openLocalAgentMemoryDatabase: open } = jest.requireMock<
    typeof import('../../storage/secureDatabase')
  >('../../storage/secureDatabase');
  return {
    ...actual,
    bindAutomaticRecordingVisit: (
      recordingId: string,
      visit: Parameters<typeof actual.bindAutomaticRecordingVisit>[1],
    ) => actual.bindAutomaticRecordingVisit(recordingId, visit, open),
  };
});

test('a failed optional visit link leaves saved audio successful and needs no recording retry', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    const visit = {
      id: 'synthetic-visit',
      effectiveAt: '2090-12-01T10:00:00+09:00',
      status: 'scheduled' as const,
    };
    jest.mocked(selectAutomaticRecordingVisit).mockResolvedValueOnce(visit);
    // Fail the actual bindAutomaticRecordingVisit storage port, not the binder:
    // rethrowing this failure would make the production screen mark saved audio pending.
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockRejectedValueOnce(
        new Error('synthetic association storage failure'),
      );
    const { service } = createService();
    // The synthetic capture writes actual saved-audio metadata before association.
    jest.mocked(service.saveSource).mockImplementationOnce(async () => {
      await repository.put('source_record', savedSource);
      return savedSource;
    });
    const view = await render(
      <RecordingScreen
        service={service}
        onBack={jest.fn()}
        onOpenSavedRecordings={jest.fn()}
      />,
    );
    try {
      await fireEvent.press(await screen.findByTestId('recording-consent'));
      await fireEvent.press(screen.getByTestId('recording-microphone-control'));
      expect(selectAutomaticRecordingVisit).toHaveBeenCalledTimes(1);
      expect(openLocalAgentMemoryDatabase).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('recording-microphone-control'));
      expect(service.stop).toHaveBeenCalledTimes(1);
      expect(service.saveSource).toHaveBeenCalledWith(completed);
      await expect(
        repository.get('source_record', completed.id),
      ).resolves.toEqual(savedSource);
      await waitFor(() =>
        expect(openLocalAgentMemoryDatabase).toHaveBeenCalledTimes(1),
      );
      expect(
        jest.mocked(service.saveSource).mock.invocationCallOrder[0],
      ).toBeLessThan(
        jest.mocked(openLocalAgentMemoryDatabase).mock.invocationCallOrder[0]!,
      );
      await waitFor(() =>
        expect(
          within(screen.getByTestId('recording-result')).getByText(
            t('recording.saved'),
          ),
        ).toBeVisible(),
      );
      expect(screen.queryByText(t('recording.sourcePending'))).toBeNull();
      expect(screen.queryByText(t('recording.errors.sourceSave'))).toBeNull();
      expect(screen.queryByTestId('recording-retry-save')).toBeNull();
      expect(screen.getByTestId('recording-new-take')).toBeEnabled();
    } finally {
      await view.unmount();
    }
  });
});
