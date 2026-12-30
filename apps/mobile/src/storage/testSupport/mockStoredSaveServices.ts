import type { ConversationExecutionAdapter } from '../../ragConversation/conversationExecutionLease';
import type { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';

/** The device services a save of a stored original can reach: Keychain,
 * native protection, Calendar and the encrypted database, all synthetic. */
export const mockDevice = {
  protection: jest.fn(async () => true),
  subscribeProtection: jest.fn(() => () => {}),
  /** Replaces the native execution bridge, for a test in which the app is left. */
  execution: undefined as ConversationExecutionAdapter | undefined,
  keychain: new Map<string, { username: string; password: string }>(),
  database: undefined as unknown,
  bookmarks: undefined as unknown,
  calendar: undefined as ReturnType<typeof calendarFixture> | undefined,
};
jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: async ({ service }: { service: string }) =>
    mockDevice.keychain.get(service) ?? false,
  setGenericPassword: async (
    username: string,
    password: string,
    { service }: { service: string },
  ) => {
    mockDevice.keychain.set(service, { username, password });
    return true;
  },
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: async () => mockDevice.database,
  openLocalStorage: async () =>
    jest
      .requireActual('@orot/storage')
      .createRecordRepository(mockDevice.database),
  isCurrentLocalAgentMemoryDatabase: (owner: unknown) =>
    owner === mockDevice.database,
}));
// Jest cannot run the production opener's dynamic imports; it returns this
// same storage over the open database.
jest.mock('../../memory/openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: async () => mockDevice.bookmarks,
}));
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockDevice.calendar!.bridge,
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () =>
    mockDevice.execution ?? {
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: mockDevice.protection,
      subscribe: mockDevice.subscribeProtection,
    },
}));
