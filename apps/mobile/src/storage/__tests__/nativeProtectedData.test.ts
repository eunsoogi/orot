import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { AppState, NativeEventEmitter, Platform } from 'react-native';
import { createNativeProtectedDataWitness } from '../nativeProtectedData';

jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn() },
  NativeEventEmitter: jest.fn(),
  NativeModules: {},
  Platform: { OS: 'ios' },
}));

const setExecution = mockNativeModulePerTest('ConversationExecutionModule');

const protectionModule = {
  protectedDataAvailable: jest.fn(),
  addListener: jest.fn(),
  removeListeners: jest.fn(),
};
const nativeRemove = jest.fn();
const phaseRemove = jest.fn();
const addListener = jest.fn(
  (_name: string, _listener: (value: unknown) => void) => ({
    remove: nativeRemove,
  }),
);

beforeEach(() => {
  jest.clearAllMocks();
  setExecution(protectionModule);
  Object.assign(Platform, { OS: 'ios' });
  Object.assign(AppState, { currentState: 'active' });
  Object.assign(NativeEventEmitter.prototype, { addListener });
  jest
    .mocked(AppState.addEventListener)
    .mockReturnValue({ remove: phaseRemove });
});

test('requires the iOS bridge and an explicit positive protection read', async () => {
  Object.assign(Platform, { OS: 'android' });
  expect(createNativeProtectedDataWitness()).toBeNull();
  Object.assign(Platform, { OS: 'ios' });
  setExecution.restore();
  expect(createNativeProtectedDataWitness()).toBeNull();
  setExecution(protectionModule);
  const witness = createNativeProtectedDataWitness()!;
  protectionModule.protectedDataAvailable
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('synthetic'));
  await expect(witness.confirmAvailable()).resolves.toBe(true);
  for (let i = 0; i < 3; i += 1)
    await expect(witness.confirmAvailable()).resolves.toBe(false);
});

test('reports only actual protection transitions and never registers for AppState', () => {
  const witness = createNativeProtectedDataWitness()!;
  const onLoss = jest.fn();
  const onAvailable = jest.fn();
  const cleanup = witness.subscribeToLoss(onLoss, onAvailable);
  const [, receiveNative] = addListener.mock.calls[0];
  expect(AppState.addEventListener).not.toHaveBeenCalled();
  receiveNative({ kind: 'expired', requestId: 'synthetic' });
  receiveNative({ kind: 'protectedData', available: 'false' });
  receiveNative({ kind: 'protectedData', available: true });
  expect(onAvailable).toHaveBeenCalledTimes(1);
  expect(onLoss).not.toHaveBeenCalled();
  receiveNative({ kind: 'protectedData', available: false });
  expect(onLoss).toHaveBeenCalledTimes(1);
  expect(witness.isForeground()).toBe(true);
  Object.assign(AppState, { currentState: 'inactive' });
  expect(witness.isForeground()).toBe(false);
  cleanup();
  expect(nativeRemove).toHaveBeenCalledTimes(1);
  expect(phaseRemove).not.toHaveBeenCalled();
});
