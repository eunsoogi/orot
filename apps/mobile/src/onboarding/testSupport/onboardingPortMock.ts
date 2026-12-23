import type { HealthKitSyncProgress } from '../../healthkit/syncProgress';
import type { RecordSyncOnboardingPort } from '../recordSyncOnboardingPort';
import { recordSyncOnboardingFeatures } from '../recordSyncOnboardingPort';

const idleProgress: HealthKitSyncProgress = {
  phase: 'idle',
  features: [],
  succeededCount: 0,
  failedCount: 0,
};

/** A Health-capable device with no mark, undetermined Calendar, and no saved opt-in. */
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
  readCalendarMark: jest.fn<
    ReturnType<RecordSyncOnboardingPort['readCalendarMark']>,
    []
  >(),
  writeCalendarMark: jest.fn<
    ReturnType<RecordSyncOnboardingPort['writeCalendarMark']>,
    Parameters<RecordSyncOnboardingPort['writeCalendarMark']>
  >(),
  readCalendarAccess: jest.fn<
    ReturnType<RecordSyncOnboardingPort['readCalendarAccess']>,
    []
  >(),
  readSelection: jest.fn<
    ReturnType<RecordSyncOnboardingPort['readSelection']>,
    []
  >(),
  configure: jest.fn<
    ReturnType<RecordSyncOnboardingPort['configure']>,
    Parameters<RecordSyncOnboardingPort['configure']>
  >(),
  retryHealthKitSync: jest.fn<
    ReturnType<RecordSyncOnboardingPort['retryHealthKitSync']>,
    Parameters<RecordSyncOnboardingPort['retryHealthKitSync']>
  >(),
  requestCalendarAccessAndSync: jest.fn<
    ReturnType<RecordSyncOnboardingPort['requestCalendarAccessAndSync']>,
    Parameters<RecordSyncOnboardingPort['requestCalendarAccessAndSync']>
  >(),
  syncCalendarOnly: jest.fn<
    ReturnType<RecordSyncOnboardingPort['syncCalendarOnly']>,
    []
  >(),
  getHealthKitProgress: jest.fn<
    ReturnType<RecordSyncOnboardingPort['getHealthKitProgress']>,
    []
  >(),
  subscribeHealthKitProgress: jest.fn<
    ReturnType<RecordSyncOnboardingPort['subscribeHealthKitProgress']>,
    Parameters<RecordSyncOnboardingPort['subscribeHealthKitProgress']>
  >(),
} satisfies RecordSyncOnboardingPort;

export function resetOnboardingPort() {
  const port = mockOnboardingPort;
  port.isHealthDataAvailable.mockResolvedValue(true);
  port.supportedFeatures.mockReturnValue(recordSyncOnboardingFeatures);
  port.readMark.mockResolvedValue(null);
  port.writeMark.mockResolvedValue();
  port.readCalendarMark.mockResolvedValue(null);
  port.writeCalendarMark.mockResolvedValue();
  port.readCalendarAccess.mockResolvedValue('notDetermined');
  port.readSelection.mockResolvedValue([]);
  port.configure.mockImplementation(async (_selected, onAuth) => {
    onAuth();
    return { status: 'complete', attemptedFeatures: [] };
  });
  port.retryHealthKitSync.mockResolvedValue({
    status: 'complete',
    attemptedFeatures: [],
  });
  port.requestCalendarAccessAndSync.mockImplementation(async onAccess => {
    onAccess?.('fullAccess');
    return { status: 'synced', access: 'fullAccess' };
  });
  port.syncCalendarOnly.mockResolvedValue({
    status: 'synced',
    access: 'fullAccess',
  });
  port.getHealthKitProgress.mockReturnValue(idleProgress);
  port.subscribeHealthKitProgress.mockReturnValue(() => {});
}
