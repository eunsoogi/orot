import { installNativeModule } from '../../../../test-support/installNativeModule';
import type { SqlDatabase } from '@orot/storage';
import { act } from '@testing-library/react-native';
import { AppState } from 'react-native';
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

  AppState.currentState = 'active';
  const restoreExecution = installNativeModule('ConversationExecutionModule', {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  });
  const scene = installOverviewNativeSceneFixture();
  try {
    await work();
  } finally {
    AppState.currentState = appState;
    scene.restore();
    restoreExecution();
  }
}

/** Hide conversation `id`, check the screen, undo, check it again, all
 * without reopening the screen. */
export async function hideThenUndo(
  database: SqlDatabase,
  storage: {
    hideSession(
      id: string,
      version: number,
    ): Promise<number | null | undefined>;
    undoHiddenSession(id: string, version: number): Promise<unknown>;
  },
  id: string,
  hidden: () => Promise<unknown>,
  restored: () => Promise<unknown>,
) {
  const { rows } = await database.execute(
    'SELECT version FROM conversation_artifact_sessions WHERE id = ?',
    [id],
  );
  let next = -1;
  await act(async () => {
    next = (await storage.hideSession(id, rows[0]!.version as number)) ?? -1;
  });
  await hidden();
  await act(async () => {
    await storage.undoHiddenSession(id, next);
  });
  await restored();
}
