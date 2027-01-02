import { AppState, type AppStateStatus } from 'react-native';
import * as nativeProtection from '../../storage/nativeProtectedData';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';

export function mockDirectPhotoAppState(permission = true) {
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const phases = new Set<(phase: AppStateStatus) => void>();
  // The Jest setup of React Native already mocks this function. Restoring the
  // spy also empties that mock, and the next screen would get no subscription.
  const listen = jest.mocked(AppState.addEventListener);
  const nativeListener = jest.isMockFunction(listen)
    ? listen.getMockImplementation()
    : undefined;
  const appStateSubscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, cb) => {
      phases.add(cb);
      return {
        remove: () => {
          phases.delete(cb);
        },
      };
    });
  const native = new Set<(event: ConversationExecutionEvent) => void>();
  const phase = (next: AppStateStatus) => {
    AppState.currentState = next;
    for (const listener of [...phases]) listener(next);
    for (const listener of [...native])
      listener({ kind: next === 'active' ? 'foreground' : 'phase' });
  };
  const end = jest.fn();
  let protectedData = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => protectedData,
    begin: async () => permission,
    isActive: async () => permission,
    end,
    subscribe(listener) {
      native.add(listener);
      return () => {
        native.delete(listener);
      };
    },
  });
  const witness = jest
    .spyOn(nativeProtection, 'createNativeProtectedDataWitness')
    .mockReturnValue({
      isForeground: () => AppState.currentState === 'active',
      readAvailability: async () => protectedData,
      confirmAvailable: async () => protectedData,
      subscribeToLoss: () => () => {},
    });
  return {
    phase,
    end,
    loseProtection() {
      protectedData = false;
      for (const listener of [...native])
        listener({ kind: 'protectedData', available: false });
    },
    regainProtection() {
      protectedData = true;
      for (const listener of [...native])
        listener({ kind: 'protectedData', available: true });
    },
    restore() {
      AppState.currentState = previousPhase;
      appStateSubscription.mockRestore();
      if (nativeListener) listen.mockImplementation(nativeListener);
      witness.mockRestore();
    },
  };
}
