import { AppState, NativeModules } from 'react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { installOverviewNativeSceneFixture } from './overviewNativeSceneFixture';
import * as artifactFreshness from '../../../storage/conversationArtifactFreshness';
import * as evidenceFreshness from '../../../storage/retainedEvidenceFreshness';
import * as periods from '../../../storage/symptomSummaryPeriods';

/** Callers mock react-native-keychain and conversationExecutionNative. */
/** Every content, evidence and aggregate check the save path runs. */
export function spyValidation() {
  const spies = [
    jest.spyOn(artifactFreshness, 'assertConversationArtifactCurrent'),
    jest.spyOn(evidenceFreshness, 'assertRetainedEvidenceCurrent'),
    jest.spyOn(periods, 'assertSummaryPeriodCurrent'),
  ];
  return {
    reset: () => spies.forEach(spy => spy.mockClear()),
    calls: () => spies.map(spy => spy.mock.calls.length),
    restore: () => spies.forEach(spy => spy.mockRestore()),
  };
}

export function selectModel(model: { providerId: string; modelId: string }) {
  jest.mocked(getGenericPassword).mockResolvedValue({
    service: 'com.orot.mobile.provider-selection.v1',
    username: 'provider-selection',
    password: JSON.stringify(model),
    storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
  });
}

export async function withScene(work: () => Promise<void>) {
  const appState = AppState.currentState;
  const native = NativeModules.ConversationExecutionModule;
  AppState.currentState = 'active';
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  };
  const scene = installOverviewNativeSceneFixture();
  try {
    await work();
  } finally {
    AppState.currentState = appState;
    scene.restore();
    NativeModules.ConversationExecutionModule = native;
  }
}
