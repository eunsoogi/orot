import { RecoveryHistory as History } from '../testSupport/RecoveryHistory';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { conversationHistoryPageOption } from '../../aiFeatures/integration/conversationHistoryPageOption';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { captureNativeConversationSelectionWitness } from '../../providers/selection/conversationNativeSelectionWitness';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createFeatureSelectors } from '../../aiFeatures/integration/selectReportSession';
import { appleFoundationModelsProvider } from '../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { t } from '../../i18n';
import { createConversationSessions } from '../conversationSessions';
import { setup } from '../testSupport/continuousSessionFixture';

jest.mock(
  '../../storage/deviceKeychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
const provider = appleFoundationModelsProvider;
const model = {
  providerId: provider.id,
  modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
};

test('retrying a rejected saved history page under the same measured lease is read-only when model capacity disappears', async () => {
  const fixture = await setup(model);
  const availability = jest
    .spyOn(provider, 'getAvailability')
    .mockResolvedValue({
      status: 'available',
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    });
  const generate = jest
    .spyOn(provider, 'generate')
    .mockRejectedValue(Error('Unexpected request'));
  const stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      throw Error('Unexpected stream');
    });
  await providerSelectionStore.save(model);
  const now = '2026-11-16T00:00:00.000Z';
  const original = await fixture.storage.continuousSession(
    model,
    'synthetic-canonical',
    now,
    new AbortController().signal,
  );
  await fixture.storage.startRequest({
    id: 'synthetic-turn',
    sessionId: original.id,
    sessionVersion: original.version,
    question: 'Synthetic saved question',
    createdAt: now,
  });
  await fixture.storage.append({
    id: 'synthetic-turn',
    sessionId: original.id,
    createdAt: now,
    question: 'Synthetic saved question',
    answer: 'Synthetic saved answer',
    providerId: model.providerId,
    modelId: model.modelId,
    status: 'complete',
    sources: [],
    citations: [],
  });
  const originalRead = fixture.storage.readSessionPresentationMany;
  const presentation = jest
    .spyOn(fixture.storage, 'readSessionPresentationMany')
    .mockRejectedValueOnce(Error('Synthetic protected first-page rejection'))
    .mockImplementation((...args) => originalRead(...args));
  const openStorage = async () => fixture.storage;
  const loadLocalData = async () =>
    ({ openConversationArtifactStorage: openStorage }) as AiFeatureLocalData;
  const { selectedAi } = createFeatureSelectors(undefined);
  const select = jest.fn(() => selectedAi('conversation-text'));
  const options = continuousSessionOption(select, openStorage, () =>
    captureNativeConversationSelectionWitness(),
  );
  const store = createConversationSessions({
    ...fixture.options,
    ...options,
    restoreSessionPage: conversationHistoryPageOption(
      { loadLocalData, registry: fixture.registry },
      openStorage,
    ),
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(openStorage),
  });
  const view = await render(<History store={store} />);
  try {
    await act(async () => {
      store.setRootConversationVisible(true);
      await store.synchronizeModel();
    });
    const retry = await screen.findByText(
      t('ragConversation.history.retryRestore'),
    );
    const id = store.getSnapshot().activeId;
    const lease = store.toolSourceSessionId(id);
    expect(lease).toBe(original.id);
    expect(presentation).toHaveBeenCalledTimes(1);
    expect(availability).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
    // Same exact saved choice, but a new native read would report no size.
    availability.mockResolvedValue({ status: 'available' });
    await fireEvent.press(retry);
    await waitFor(() =>
      expect(
        store.getSnapshot().sessions.find(row => row.id === id)?.restoreFailed,
      ).toBe(false),
    );
    expect(store.getSnapshot().activeId).toBe(id);
    expect(store.toolSourceSessionId(id)).toBe(lease);
    expect(await screen.findByText('Synthetic saved answer')).toBeTruthy();
    expect(presentation).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByText(t('ragConversation.history.retryRestore')),
    ).toBeNull();
    // The existing read-only retry is deliberately not a new admission or model request.
    expect(select).toHaveBeenCalledTimes(1);
    expect(availability).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    // Prove that the changed simulated reply is actually unavailable to a new entry.
    await expect(selectedAi('conversation-text')).rejects.toMatchObject({
      status: 'unavailable',
    });
    expect(availability).toHaveBeenCalledTimes(2);
    expect(generate).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    fixture.store.dispose();
    fixture.close();
    jest.restoreAllMocks();
  }
});

test('the mounted model-selection Retry rechecks an available unsized choice and still opens no conversation', async () => {
  const fixture = await setup(model);
  await providerSelectionStore.save(model);
  const availability = jest
    .spyOn(provider, 'getAvailability')
    .mockResolvedValue({
      status: 'available',
    });
  const generate = jest
    .spyOn(provider, 'generate')
    .mockRejectedValue(Error('Unexpected request'));
  const stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      throw Error('Unexpected stream');
    });
  const { selectedAi } = createFeatureSelectors(undefined);
  const select = jest.fn(() => selectedAi('conversation-text'));
  const openStorage = jest.fn(async () => fixture.storage);
  const options = continuousSessionOption(select, openStorage, () =>
    captureNativeConversationSelectionWitness(),
  );
  const store = createConversationSessions({ ...fixture.options, ...options });
  const view = await render(<History store={store} />);
  try {
    await act(async () => {
      store.setRootConversationVisible(true);
      await store.synchronizeModel().catch(() => {});
    });
    const retry = await screen.findByText(
      t('ragConversation.history.retryRestore'),
    );
    const id = store.getSnapshot().activeId;
    const currentRow = () =>
      store.getSnapshot().sessions.find(row => row.id === id);
    expect(currentRow()?.modelSelectionFailed).toBe(true);
    expect(select).toHaveBeenCalledTimes(1);
    expect(openStorage).not.toHaveBeenCalled();
    await fireEvent.press(retry);
    await waitFor(() => expect(select).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(currentRow()?.modelSelectionFailed).toBe(true));
    expect(
      await screen.findByText(t('ragConversation.history.retryRestore')),
    ).toBeTruthy();
    expect(availability).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().activeId).toBe(id);
    expect(store.toolSourceSessionId(id)).toBeNull();
    expect(openStorage).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    fixture.store.dispose();
    fixture.close();
    jest.restoreAllMocks();
  }
});
