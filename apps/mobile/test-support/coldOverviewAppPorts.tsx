import './mocks/backupReady';
import './mocks/safeArea';

// Shared cold-start services. Each suite supplies its own metrics and storage owners.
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
jest.mock('../src/healthkit/autoSyncLocal', () => ({
  syncLocalPreviouslyRequestedHealthKit: jest.fn(async () => ({
    status: 'skipped',
    attemptedFeatures: [],
  })),
}));
jest.mock('../src/healthkit/foregroundWorkoutObservation', () => ({
  observeForegroundWorkoutChanges: jest.fn(() => () => {}),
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
export {};
