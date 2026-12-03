import { AppState, type AppStateStatus } from 'react-native';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { installOverviewNativeSceneFixture } from './overviewNativeSceneFixture';

/** Drives React Native and native protection independently during the saved Visit handoff. */
export function installSavedVisitReturnFixture() {
  const app = new Set<(state: AppStateStatus) => void>();
  const appEvents = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, fn) => {
      app.add(fn);
      return { remove: () => app.delete(fn) };
    });
  const native = new Set<
    Parameters<
      NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
    >[0]
  >();
  let authorized = true;
  const scene = installOverviewNativeSceneFixture();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => authorized,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(cb) {
      native.add(cb);
      return () => {
        native.delete(cb);
      };
    },
  });
  return {
    app,
    native,
    scene,
    setAuthorized(value: boolean) {
      authorized = value;
    },
    restore() {
      scene.restore();
      appEvents.mockRestore();
    },
  };
}
