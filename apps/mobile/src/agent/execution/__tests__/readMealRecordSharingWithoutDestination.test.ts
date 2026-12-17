import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { readMealRecordSharingWithoutDestination } from '../readMealRecordSharingWithoutDestination';

test('requires current protected storage and does not confuse PCC with on-device', async () => {
  let current = true;
  const selection = {
    liveWitness: () => () => current,
    loadStrict: jest.fn(async () => ({
      providerId: APPLE_PROVIDER_ID,
      modelId: 'fixture',
    })),
  };
  const signal = new AbortController().signal;
  const protection = { confirmAvailable: jest.fn(async () => true) };
  protection.confirmAvailable.mockResolvedValueOnce(false);
  expect(
    await readMealRecordSharingWithoutDestination(
      signal,
      selection,
      protection,
    ),
  ).toBeNull();
  expect(selection.loadStrict).not.toHaveBeenCalled();
  selection.loadStrict.mockResolvedValueOnce({
    providerId: 'apple-pcc',
    modelId: 'fixture',
  });
  expect(
    await readMealRecordSharingWithoutDestination(
      signal,
      selection,
      protection,
    ),
  ).toBeNull();
  selection.loadStrict.mockRejectedValueOnce(new Error('unreadable'));
  expect(
    await readMealRecordSharingWithoutDestination(
      signal,
      selection,
      protection,
    ),
  ).toBeNull();
  const local = await readMealRecordSharingWithoutDestination(
    signal,
    selection,
    protection,
  );
  expect(local?.enabled).toBe(true);
  expect(local?.current()).toBe(true);
  current = false;
  expect(local?.current()).toBe(false);
});
