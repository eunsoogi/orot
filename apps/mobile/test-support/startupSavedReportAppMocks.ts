/* Module mocks for hosting the configured App over a synthetic saved-report
 * archive. Import this module before App: each jest.mock registers when this
 * module is evaluated, so later requires of App receive the mocks. Native
 * inboxes are empty, so the ordinary At a Glance entry wins. No device,
 * Simulator, model call or real health data takes part. */

jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
}));
// The seeded in-memory archive stands in for the encrypted primary database.
jest.mock('../src/storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../src/routes/overview/useOverviewMetrics');
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../src/healthkit/autoSyncLocal', () => ({
  syncLocalPreviouslyRequestedHealthKit: jest.fn(async () => ({
    status: 'skipped',
    attemptedFeatures: [],
  })),
}));
jest.mock('../src/healthkit/foregroundWorkoutObservation', () => ({
  observeForegroundWorkoutChanges: jest.fn(() => () => {}),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock('../src/appEntry/rootURLBridge', () => ({
  rootURLBridge: {
    peek: jest.fn(async () => null),
    acknowledge: jest.fn(),
    subscribe: jest.fn(() => () => {}),
  },
}));
jest.mock('../src/appointmentReminders/nativeReminderBridge', () => ({
  appointmentReminderPort: {
    readSelection: jest.fn(async () => null),
    authorizationStatus: jest.fn(async () => 'authorized'),
    replace: jest.fn(async () => {}),
  },
  consumeAppointmentReminderTarget: jest.fn(async () => null),
  consumeDailyReminderTarget: jest.fn(async () => null),
  acknowledgeDailyReminderTarget: jest.fn(),
  subscribeAppointmentReminderOpened: jest.fn(() => () => {}),
}));
jest.mock('../src/replyNotifications/nativeReplyNotifications', () => ({
  nativeReplyNotifications: () => ({
    consumeTarget: async () => null,
    clear: async () => {},
  }),
}));
jest.mock('../src/appointmentReminders/dailyReminderIntentStore', () => ({
  dailyReminderIntentStore: {
    read: jest.fn(async () => null),
    write: jest.fn(),
  },
}));
jest.mock(
  '../src/aiFeatures/integration/dailyReportConversationIntentStore',
  () => ({
    dailyReportConversationIntentStore: {
      read: async () => null,
      version: () => 0,
      retryDismissals: async () => {},
    },
  }),
);

export {};
