import { Alert } from 'react-native';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import type { MemorySettingsOwner } from '../memorySettingsReadPort';
import { recoverMemorySetting } from '../recoverMemorySetting';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(),
}));
jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each([
  ['confirmed', 'off', 1],
  ['cancelled', undefined, 0],
  ['replaced', undefined, 0],
  ['foreground-return', undefined, 0],
  ['newly-readable', 'on', 0],
  ['unverified', undefined, 1],
] as const)(
  'ordinary memory recovers only its reviewed scope (%s)',
  async (mode, value, writes) => {
    let lose = () => {};
    const verify = jest.fn(async () => true);
    const dispose = jest.fn();
    jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(verify);
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      readAvailability: verify,
      confirmAvailable: verify,
      subscribeToLoss: listener => {
        lose = listener;
        return dispose;
      },
    });
    const revoke = jest.fn(async () => mode !== 'unverified');
    const owner = { revoke } as unknown as MemorySettingsOwner;
    const foreign = { revoke: jest.fn() } as unknown as MemorySettingsOwner;
    const openOwner = jest.fn(async () => owner);
    if (mode === 'replaced')
      openOwner.mockResolvedValueOnce(owner).mockResolvedValueOnce(foreign);
    const read = jest
      .fn<Promise<'on' | 'off' | 'unavailable'>, [MemorySettingsOwner]>()
      .mockResolvedValueOnce('unavailable')
      .mockResolvedValueOnce(mode === 'newly-readable' ? 'on' : 'unavailable')
      .mockResolvedValueOnce('off');
    const prompt = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _message, buttons) => {
        expect(revoke).not.toHaveBeenCalled();
        if (mode === 'foreground-return') lose();
        buttons?.[mode === 'cancelled' ? 0 : 1]?.onPress?.();
      });
    const publish = jest.fn();
    await recoverMemorySetting({
      title: 'Synthetic selected rule',
      signal: new AbortController().signal,
      current: () => true,
      openOwner,
      readSettings: read,
      publish,
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledTimes(writes);
    expect(foreign.revoke).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
    if (value)
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ owner }),
        value,
      );
    else expect(publish).not.toHaveBeenCalled();
  },
);
