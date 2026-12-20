import { openMigratedConnection } from '../../../test-support/withMigratedDatabase';
import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeBridge,
  type ChatGPTPlanNativeEvent,
} from '@orot/provider-openai';
import { type ReactNode, useSyncExternalStore } from 'react';
import { createOrdinaryConversationMemoryEnrollmentStore } from '../../storage/ordinaryConversationMemoryEnrollment';
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';
import { t } from '../../i18n';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ConversationSteeringComposer } from '../ConversationSteeringComposer';
import { createConversationSessions } from '../conversationSessions';
import type { StoreDirectPhoto } from '../conversationStoredPhotos';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { directPhotoComposerFixtureSurface } from './DirectPhotoComposerFixtureSurface';
export const onSendText = jest.fn();
export const onPickOCR = jest.fn();
const date = '2026-10-05T00:00:00.000Z';
export async function directPhotoComposerFixture({
  database,
  mediaTools,
  supported = true,
  hold = false,
  granted = true,
  holdGrant = false,
  withWorkspace = false,
  beforeWrite,
  storeDirectPhoto,
  isEntryCurrent = () => true,
  ownsDraftRoute,
  enableOrdinaryMemory = false,
  seed,
  entryChoices,
  photoAnswer = '합성 이미지 설명',
}: {
  database?: import('@orot/storage').SqlDatabase;
  mediaTools?: import('../../aiFeatures/integration/conversationMediaToolSource').ConversationMediaToolSource;
  supported?: boolean;
  hold?: boolean;
  granted?: boolean;
  holdGrant?: boolean;
  withWorkspace?: boolean;
  beforeWrite?: () => Promise<void>;
  storeDirectPhoto?: StoreDirectPhoto;
  isEntryCurrent?: () => boolean;
  ownsDraftRoute?: () => boolean;
  enableOrdinaryMemory?: boolean;
  seed?: (
    storage: ReturnType<typeof createConversationArtifactStorage>,
  ) => Promise<void>;
  entryChoices?: ReactNode;
  photoAnswer?: string;
} = {}) {
  const f = database
    ? { database, close: () => {} }
    : await openMigratedConnection(openSqliteTestDatabase(':memory:'));

  const storage = createConversationArtifactStorage(f.database);
  await storage.createSession('selected', await storage.currentGeneration());
  await seed?.(storage);
  const enroll = createOrdinaryConversationMemoryEnrollmentStore(f.database);
  const deviceEpoch = 'a'.repeat(64);
  const permission = enableOrdinaryMemory
    ? await enroll.replace(await enroll.read(), deviceEpoch, () => true)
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
  const strict = jest.fn();
  const createOptions = () =>
    ({
      mediaTools,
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
      restoreSession: strict,
      restoreSessionPage: strict,
      storeDirectPhoto,
      async writeDirectPhotoReply(...args) {
        await beforeWrite?.();
        await storage.writeDirectPhotoReply(...args);
      },
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => 'unexpected',
        now: () => date,
      }),
    }) satisfies NonNullable<Parameters<typeof createConversationSessions>[0]>;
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
  const start = jest.fn(async (...[requestId]: Parameters<Start>) => {
    if (!hold) publishReply(requestId);
  });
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
    bridge,
    model: {
      slug: modelId,
      displayName: 'Synthetic image model',
      supportsDirectPhoto: supported,
    },
    requestIDFactory: () => 'image-request',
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
  const session = (snapshot = store.getSnapshot()) =>
    snapshot.sessions.find(item => item.id === snapshot.activeId)!;
  const visible = Object.assign(() => isEntryCurrent(), {
    routeOwnsDraft: ownsDraftRoute,
  });
  function CurrentView() {
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const active = session(snapshot);
    const composer = (
      <ConversationSteeringComposer
        store={store}
        session={active}
        isEntryCurrent={visible}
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
      isEntryCurrent: visible,
    });
  }
  return {
    store,
    createOptions,
    storage,
    optedIn: permission?.enabled === true,
    memoryCapture,
    memorySave,
    close: () => {
      store.dispose();
      f.close();
    },
    session,
    view: <CurrentView />,
    renderView: () => <CurrentView />,
    start,
    ordinary,
    cancel,
    release: () => releaseGrant(),
    completePhoto: () => publishReply('image-request'),
    retire() {
      current = false;
      invalidate?.();
      invalidateGrant?.();
      releaseGrant();
    },
  };
}
