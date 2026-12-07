import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { claimDailyReminderPrompt } from '../dailyReminderPromptReceipt';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));

beforeEach(() => {
  const receipts = new Map<
    string,
    Awaited<ReturnType<typeof getGenericPassword>>
  >();
  jest
    .mocked(getGenericPassword)
    .mockReset()
    .mockImplementation(
      async options => receipts.get(options?.service ?? '') ?? false,
    );
  jest
    .mocked(setGenericPassword)
    .mockReset()
    .mockImplementation(async (username, password, options) => {
      const service = options?.service ?? '';
      const storage = STORAGE_TYPE.AES_GCM_NO_AUTH;
      receipts.set(service, { service, storage, username, password });
      return { service, storage };
    });
});

test('the protected watermark rejects A after B and only allows each strictly newer accepted timestamp once', async () => {
  const first = new Date(Date.now() - 2000).toISOString();
  const second = new Date(Date.now() - 1000).toISOString();
  expect(await claimDailyReminderPrompt(first)).toBe(true);
  expect(await claimDailyReminderPrompt(second)).toBe(true);
  expect(await claimDailyReminderPrompt(first)).toBe(false);
  expect(await claimDailyReminderPrompt(second)).toBe(false);
  expect(setGenericPassword).toHaveBeenCalledTimes(2);
});

test('protected write failure does not claim the report request', async () => {
  const delivered = new Date(Date.now() - 2000).toISOString();
  jest.mocked(setGenericPassword).mockResolvedValueOnce(false);
  await expect(claimDailyReminderPrompt(delivered)).rejects.toThrow(
    'receipt unavailable',
  );
  expect(await claimDailyReminderPrompt(delivered)).toBe(true);
});

test('a later delivery for an already requested report date is not fresh', async () => {
  const first = new Date(Date.now() - 4000).toISOString();
  const later = new Date(Date.now() - 2000).toISOString();
  const latest = new Date(Date.now() - 1000).toISOString();
  expect(await claimDailyReminderPrompt(first, '2026-12-07|Asia/Seoul')).toBe(
    true,
  );
  // Another delivery ID for the same date requests and saves nothing again.
  expect(await claimDailyReminderPrompt(later, '2026-12-07|Asia/Seoul')).toBe(
    false,
  );
  expect(await claimDailyReminderPrompt(latest, '2026-12-08|Asia/Seoul')).toBe(
    true,
  );
});
