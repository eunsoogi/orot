import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
  type ChatGPTPlanNativeEvent,
} from '@orot/provider-openai';
import { type ReactNode, useSyncExternalStore } from 'react';
import { runMigrations } from '@orot/storage';
import { createOrdinaryConversationMemoryEnrollmentStore } from '../../storage/ordinaryConversationMemoryEnrollment';
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';
import { t } from '../../i18n';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ConversationSteeringComposer } from '../ConversationSteeringComposer';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { directPhotoComposerFixtureSurface } from './DirectPhotoComposerFixtureSurface';
export const onSendText = jest.fn();
export const onPickOCR = jest.fn();
const date = '2026-10-05T00:00:00.000Z';
export async function directPhotoComposerFixture({
  databasePath = ':memory:',
  retainAuthoredCaption = false,
  supported = true,
  externalBridge,
  hold = false,
  granted = true,
  holdGrant = false,
  withWorkspace = false,
  beforeWrite,
  isEntryCurrent = () => true,
  ownsDraftRoute,
  enableOrdinaryMemory = false,
  seed,
  entryChoices,
  photoAnswer = '합성 이미지 설명',
}: {
  databasePath?: string;
  retainAuthoredCaption?: boolean;
  supported?: boolean;
  externalBridge?: ChatGPTPlanNativeBridge;
  hold?: boolean;
  granted?: boolean;
  holdGrant?: boolean;
  withWorkspace?: boolean;
  beforeWrite?: () => Promise<void>;
  isEntryCurrent?: () => boolean;
  ownsDraftRoute?: () => boolean;
  enableOrdinaryMemory?: boolean;
  seed?: (
    storage: ReturnType<typeof createConversationArtifactStorage>,
  ) => Promise<void>;
  entryChoices?: ReactNode;
  photoAnswer?: string;
} = {}) {
  const f = openSqliteTestDatabase(databasePath);
  await runMigrations(f.database);
  const storage = createConversationArtifactStorage(f.database);
  await storage.createSession('selected', await storage.currentGeneration());
  await seed?.(storage);
  const enrollment = createOrdinaryConversationMemoryEnrollmentStore(
    f.database,
  );
  const deviceEpoch = 'a'.repeat(64);
  const permission = enableOrdinaryMemory
    ? await enrollment.replace(await enrollment.read(), deviceEpoch, () => true)
    : undefined;
  const memoryCapture = jest.fn(async () =>
    permission?.enabled
      ? {
          database: f.database,
          deviceEpoch,
          generation: permission.generation,
          isCurrent: () => true,
        }
      : undefined,
  );
  const memorySave = jest.fn(saveOrdinaryConversationMemoryNote);
  // Each store has its own local IDs; recreate the retention registry for each owner.
  const createOptions = (): NonNullable<
    Parameters<typeof createConversationSessions>[0]
  > => ({
    ordinaryMemory: permission?.enabled
      ? {
          capture: memoryCapture,
          save: (receipt, source, current) =>
            memorySave(receipt, source, true, current),
        }
      : undefined,
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
      async () => storage,
    ),
    restoreSession: jest.fn(),
    restoreSessionPage: jest.fn(),
    async writeDirectPhotoReply(...args) {
      await beforeWrite?.();
      await storage.writeDirectPhotoReply(...args);
    },
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => 'unexpected',
      now: () => date,
    }),
  });
  const store = createConversationSessions(createOptions());
  await store.attachExisting('selected', 0, date);
  let listener: ((event: ChatGPTPlanNativeEvent) => void) | undefined;
  let invalidate: (() => void) | undefined;
  let invalidateGrant: (() => void) | undefined;
  let releaseGrant: () => void = () => {};
  let current = true;
  type Start = NonNullable<ChatGPTPlanNativeBridge['startPhotoResponse']>;
  const publishReply = (requestId: string) => {
    listener?.({
      requestId,
      type: 'response_started',
      responseId: 'synthetic-response',
    });
    listener?.({ requestId, type: 'text_delta', text: photoAnswer });
    listener?.({ requestId, type: 'completed', text: photoAnswer });
  };
  const start = jest.fn<ReturnType<Start>, Parameters<Start>>(
    async requestId => {
      if (!hold) publishReply(requestId);
    },
  );
  const ordinary = jest.fn(async () => {});
  const cancel = jest.fn();
  const bridge: ChatGPTPlanNativeBridge = {
    startResponse: ordinary,
    startPhotoResponse: start,
    listModels: async () => [],
    subscribe(next) {
      listener = next;
      return () => {
        listener = undefined;
      };
    },
    cancelResponse: cancel,
  };
  const modelId = 'gpt-6.2-sol';
  const provider = createChatGPTPlanProvider({
    issuedClientID: 'synthetic-owner',
    bridge: externalBridge ?? bridge,
    model: {
      slug: modelId,
      displayName: 'Synthetic image model',
      supportsDirectPhoto: supported,
    },
  });
  jest.mocked(ports.pick).mockResolvedValue(syntheticDirectJPEG);
  jest.mocked(ports.authorization).mockResolvedValue({
    selected: {
      status: 'ready',
      provider,
      modelId,
      recipient: t('nextVisit.recipient.chatgpt'),
      remoteProcessing: true,
      option: {
        provider,
        modelId,
        displayName: 'Synthetic image model',
        privacyBoundary: 'selected-context-remote',
        availability: { status: 'available' },
      },
      selection: { providerId: provider.id, modelId },
    },
    current: () => current,
    subscribe(callback) {
      invalidate = callback;
      return () => {
        invalidate = undefined;
      };
    },
  });
  jest.mocked(ports.grant).mockImplementation(async () => {
    if (holdGrant)
      await new Promise<void>(resolve => {
        releaseGrant = resolve;
      });
    return granted && current
      ? {
          retainAuthoredCaption,
          current: () => current,
          subscribe(callback) {
            invalidateGrant = callback;
            return () => {
              invalidateGrant = undefined;
            };
          },
        }
      : null;
  });
  const session = () => {
    const snapshot = store.getSnapshot();
    return snapshot.sessions.find(item => item.id === snapshot.activeId)!;
  };
  function CurrentView() {
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const active = snapshot.sessions.find(
      item => item.id === snapshot.activeId,
    )!;
    const composer = (
      <ConversationSteeringComposer
        store={store}
        session={active}
        isEntryCurrent={Object.assign(() => isEntryCurrent(), {
          routeOwnsDraft: ownsDraftRoute,
        })}
        photo={{ status: 'empty', onSelect: onPickOCR, onRemove: jest.fn() }}
        onSend={onSendText}
        onCancel={jest.fn()}
        onChangeText={text => store.setDraft(session().id, text)}
      />
    );
    return directPhotoComposerFixtureSurface({
      store,
      session: active,
      composer,
      entryChoices,
      withWorkspace,
      isEntryCurrent,
    });
  }
  const renderView = () => <CurrentView />;
  return {
    store,
    createOptions,
    storage,
    database: f.database,
    optedIn: permission?.enabled === true,
    memoryCapture,
    memorySave,
    close: () => {
      store.dispose();
      f.close();
    },
    session,
    view: renderView(),
    renderView,
    start,
    ordinary,
    cancel,
    release: () => releaseGrant(),
    requestId: () => start.mock.lastCall?.[0],
    completePhoto: (id = start.mock.lastCall?.[0] ?? '') => publishReply(id),
    retire() {
      current = false;
      invalidate?.();
      invalidateGrant?.();
      releaseGrant();
    },
  };
}
