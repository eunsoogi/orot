import {
  getGenericPassword,
  setGenericPassword,
} from '../../storage/deviceKeychain';
import { acknowledgeMealExport } from '../dietExportAcknowledgement';
import { confirmFirstExport } from '../dietPrompts';

/** SPEC 4.4: the first export explains once; "계속" is kept on this device. */
jest.mock('../../storage/deviceKeychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'unlocked-this-device' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({ confirmFirstExport: jest.fn() }));

beforeEach(() => jest.clearAllMocks());

test('"계속" is asked once and kept on this device only', async () => {
  jest.mocked(getGenericPassword).mockResolvedValueOnce(false);
  jest.mocked(confirmFirstExport).mockResolvedValueOnce(true);
  jest.mocked(setGenericPassword).mockResolvedValueOnce(false as never);
  await expect(acknowledgeMealExport()).resolves.toBe(true);
  expect(setGenericPassword).toHaveBeenCalledWith('diet-export', 'true', {
    service: 'com.orot.mobile.diet-export-acknowledged.v1',
    accessible: 'unlocked-this-device',
  });

  jest.mocked(getGenericPassword).mockResolvedValueOnce({
    password: 'true',
  } as never);
  await expect(acknowledgeMealExport()).resolves.toBe(true);
  expect(confirmFirstExport).toHaveBeenCalledTimes(1);
});

test('"취소" stops the export and a store that cannot be read asks again', async () => {
  jest.mocked(getGenericPassword).mockResolvedValueOnce(false);
  jest.mocked(confirmFirstExport).mockResolvedValueOnce(false);
  await expect(acknowledgeMealExport()).resolves.toBe(false);
  expect(setGenericPassword).not.toHaveBeenCalled();

  jest.mocked(getGenericPassword).mockRejectedValueOnce(new Error('locked'));
  jest.mocked(confirmFirstExport).mockResolvedValueOnce(true);
  await expect(acknowledgeMealExport()).resolves.toBe(true);
  expect(confirmFirstExport).toHaveBeenCalledTimes(2);
});

test('a keychain that cannot keep "계속" still exports and asks again next time', async () => {
  jest.mocked(getGenericPassword).mockResolvedValue(false);
  jest.mocked(confirmFirstExport).mockResolvedValue(true);
  jest.mocked(setGenericPassword).mockRejectedValue(new Error('locked'));
  await expect(acknowledgeMealExport()).resolves.toBe(true);
  await expect(acknowledgeMealExport()).resolves.toBe(true);
  expect(confirmFirstExport).toHaveBeenCalledTimes(2);
});
