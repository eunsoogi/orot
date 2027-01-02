import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { Alert, AppState } from 'react-native';
import { installConversationExecution } from '../../../../test-support/installConversationExecution';
import { applyChangesIn } from '../../../memory/conversationMemoryPort';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { installReceiptFixturePlatform } from './conversationReceiptFixturePlatform';
import { currentModelOwner } from './currentModelOwner';
import { apple, localData } from './featureServiceFixtures';
import { healthContextFixture } from './healthContextPersistenceFixture';

const prior = {
  id: 'turn-1',
  sessionId: 's1',
  sessionVersion: 0,
  createdAt: '2026-11-25T00:00:00.000Z',
  question: '물 마시면 좋아?',
};
export const retryCommand = '이 답변 기억해 줘';
export const originalAnswerBody = '물을 자주 마시는 방법을 알려드릴게요.';
const settle = async () => {
  for (let i = 0; i < 40; i += 1) await new Promise<void>(r => setImmediate(r));
};
const gate = () => {
  let open!: () => void;
  let hit = false;
  const wait = new Promise<void>(r => {
    open = () => {
      hit = true;
      r();
    };
  });
  return { open, wait, reached: () => hit };
};

export async function setupAnswerMemoryLockRetry(
  providerId: string,
  ragRunner: typeof runRagConversationTurn,
) {
  const f = await healthContextFixture();
  const baseStorage = createConversationArtifactStorage(f.database);
  const pause = gate();
  const entered = gate();
  let locked = false;
  let armed = true;
  let seq = 0;
  let gen = 1;
  const leases = new Set<string>();
  const listeners = new Set<(e: ConversationExecutionEvent) => void>();
  const restoreExec = installConversationExecution(async () => !locked, {
    begin: async (id: string) => Boolean(leases.add(id)),
    end: (id: string) => leases.delete(id),
    isActive: async (id: string) => leases.has(id),
    encounterProtectedDataGeneration: async () =>
      !locked && AppState.currentState === 'active'
        ? `00000000-0000-4000-8000-${String(gen).padStart(12, '0')}`
        : null,
  });
  const baseNative = conversationExecutionNative()!;
  const native = {
    ...baseNative,
    subscribe(listener: (e: ConversationExecutionEvent) => void) {
      listeners.add(listener);
      const off = baseNative.subscribe(listener);
      return () => {
        listeners.delete(listener);
        off();
      };
    },
  };
  const storage: typeof baseStorage = {
    ...baseStorage,
    async prepareAnswerMemory(...args) {
      const prepared = await baseStorage.prepareAnswerMemory(...args);
      if (!prepared) return prepared;
      return {
        ...prepared,
        async commitTerminal(op) {
          if (armed) {
            armed = false;
            entered.open();
            await pause.wait;
          }
          return prepared.commitTerminal(op);
        },
      };
    },
  };
  await storage.createSession('s1', await storage.currentGeneration());
  await storage.startRequest(prior);
  await storage.append({
    ...prior,
    providerId,
    modelId: apple.modelId,
    answer: originalAnswerBody,
    status: 'complete',
    sources: f.saved.sources,
  });
  const model = { providerId, modelId: apple.modelId };
  const provider = {
    ...apple.provider,
    id: providerId,
    capabilities: { ...apple.provider.capabilities, toolCalling: true },
    generate: jest.fn(),
  };
  const authorize = jest.fn(async () => 'authorized' as const);
  const send = createRagConversationService({
    selectedAi: async () => ({
      status: 'ready',
      selection: model,
      option: apple,
      provider,
      modelId: apple.modelId,
      recipient: 'Synthetic',
      remoteProcessing: providerId !== APPLE_PROVIDER_ID,
    }),
    consent: { authorize },
    queryConsent: { authorize },
    externalEvidence: { search: jest.fn() },
    registry: new LocalEvidenceReferenceRegistry(),
    loadLocalData: async () => ({
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    }),
    ragRunner,
  });
  const retention = createConversationSessionRetention({
    openStorage: async () => storage,
    createId: () => `turn-${++seq + 1}`,
    now: () => `2026-11-25T00:00:0${seq + 1}.000Z`,
    onAnswerStored: applyChangesIn(async () => f.database),
  });
  const restorePlatform = installReceiptFixturePlatform(() => {});
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let sessions!: ReturnType<typeof useConversationSessions>;
  const Grab = () => {
    sessions = useConversationSessions();
    return null;
  };
  const view = await render(
    <ConversationSessionsProvider
      options={{
        retention,
        execution: native,
        restoreSession: async () => [
          {
            question: prior.question,
            answer: originalAnswerBody,
            citations: [],
            completion: 'complete',
            toolMessageId: 'turn-1',
          },
        ],
      }}
    >
      <Grab />
      <ConversationScreen
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={(q, h, s, obs) =>
          send(q, h, s, {
            ...obs,
            inputOrigin: obs?.inputOrigin ?? 'composer',
            memoryCommand: true,
            suppressContextualOpening: true,
            expectedConversationModel: model,
            templateProposalOwner: currentModelOwner(model),
          })
        }
      />
    </ConversationSessionsProvider>,
  );
  await act(async () => {
    await sessions.attachExisting('s1', 0, prior.createdAt);
  });
  const active = () =>
    sessions
      .getSnapshot()
      .sessions.find(s => s.id === sessions.getSnapshot().activeId)!;
  const setLocked = async (next: boolean) => {
    await act(async () => {
      locked = next;
      if (next) gen += 1;
      for (const listener of [...listeners])
        listener({ kind: 'protectedData', available: !next });
    });
    await settle();
  };
  const submit = async (text: string) => {
    await act(async () => {
      fireEvent.changeText(screen.getByTestId('rag-conversation-input'), text);
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('rag-conversation-send'));
    });
    await settle();
  };
  const lines = async () =>
    (
      await f.database.execute(
        'SELECT request_id, item, action, state, item_id FROM conversation_changes ORDER BY rowid',
      )
    ).rows;
  return {
    f,
    storage,
    alert,
    pause,
    entered,
    active,
    lines,
    submit,
    lock: () => setLocked(true),
    unlock: () => setLocked(false),
    cleanup: async () => {
      pause.open();
      alert.mockRestore();
      await view.unmount();
      restorePlatform();
      restoreExec();
      f.close();
    },
  };
}
