import type { RecordSyncOnboardingPort } from '../recordSyncOnboardingPort';
import { recordSyncOnboardingFeatures } from '../recordSyncOnboardingPort';

/** A Health-capable device with no mark and no saved opt-in. */
export const mockOnboardingPort = {
  isHealthDataAvailable: jest.fn<Promise<boolean>, []>(),
  supportedFeatures: jest.fn<
    ReturnType<RecordSyncOnboardingPort['supportedFeatures']>,
    []
  >(),
  readMark: jest.fn<ReturnType<RecordSyncOnboardingPort['readMark']>, []>(),
  writeMark: jest.fn<
    ReturnType<RecordSyncOnboardingPort['writeMark']>,
    Parameters<RecordSyncOnboardingPort['writeMark']>
  >(),
  readSelection: jest.fn<
    ReturnType<RecordSyncOnboardingPort['readSelection']>,
    []
  >(),
  configure: jest.fn<
    ReturnType<RecordSyncOnboardingPort['configure']>,
    Parameters<RecordSyncOnboardingPort['configure']>
  >(),
} satisfies RecordSyncOnboardingPort;

export function resetOnboardingPort() {
  const port = mockOnboardingPort;
  port.isHealthDataAvailable.mockResolvedValue(true);
  port.supportedFeatures.mockReturnValue(recordSyncOnboardingFeatures);
  port.readMark.mockResolvedValue(null);
  port.writeMark.mockResolvedValue();
  port.readSelection.mockResolvedValue([]);
  port.configure.mockResolvedValue({
    status: 'complete',
    attemptedFeatures: [],
  });
}
