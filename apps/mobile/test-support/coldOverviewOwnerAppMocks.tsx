import type { SqlDatabase } from '@orot/storage';
import type { fixture as realOverviewFixture } from '../src/storage/testSupport/overviewRefocusSqliteFixture';

/** Mount the real configured app while replacing only its OS/DB ownership ports. */
let mockExactOwner: SqlDatabase | undefined;
let mockExactRead:
  Awaited<ReturnType<typeof realOverviewFixture>>['read'] | undefined;
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../src/storage/secureDatabase', () => {
  const actual = jest.requireActual('../src/storage/secureDatabase');
  return {
    ...actual,
    get readIsolatedOverview() {
      return mockExactRead;
    },
    async openLocalAgentMemoryDatabase() {
      return mockExactOwner;
    },
    isCurrentLocalAgentMemoryDatabase: (owner: SqlDatabase) =>
      owner === mockExactOwner,
  };
});
jest.mock('../src/routes/overview/readOverviewHeartWorkout', () => ({
  unavailableOverviewWorkout: { status: 'unavailable' },
  readOverviewHeartWorkout: jest.fn(async () => ({
    result: { status: 'unavailable' },
  })),
}));

jest.mock('../src/ragConversation/conversationSessions', () => {
  const actual = jest.requireActual(
    '../src/ragConversation/conversationSessions',
  );
  return {
    ...actual,
    createConversationSessions: jest.fn(actual.createConversationSessions),
  };
});
jest.mock('../src/routes/overview/useOverviewDailyReportArtifact', () => ({
  useOverviewDailyReportArtifact: () => {
    const {
      OverviewArtifactWidget,
    } = require('../src/routes/overview/OverviewArtifactWidget');
    return (
      <OverviewArtifactWidget
        intent="daily-report"
        state={{ status: 'empty' }}
        onCreate={jest.fn()}
      />
    );
  },
}));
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
    peek: jest.fn(),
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

export function setColdOverviewOwner(
  owner?: SqlDatabase,
  reader?: Awaited<ReturnType<typeof realOverviewFixture>>['read'],
) {
  mockExactOwner = owner;
  mockExactRead = reader;
}
