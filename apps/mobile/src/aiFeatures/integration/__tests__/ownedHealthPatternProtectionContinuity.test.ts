import { syntheticHealthPatternTools } from '../testSupport/healthPatternToolsFixture';
import { AppState, DeviceEventEmitter } from 'react-native';
import { installOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import type { SqlDatabase } from '@orot/storage';
import { bindCanonicalEvidenceOwner } from '../../../storage/canonicalEvidenceOwner';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createOwnedHealthPatternRoute } from '../ownedHealthPatternRoute';
import {
  sendSelectedHealthPatternChoice,
  type selectedHealthPatternTurn,
} from '../selectedHealthPatternTurn';

test('the stock owner distinguishes native protection loss from an ordinary AppState edge', async () => {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  let generation = 'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc';
  const nativeGeneration = jest.fn(async () =>
    AppState.currentState === 'active' ? generation : null,
  );
  const native = installOverviewNativeSceneFixture({
    encounterProtectedDataGeneration: nativeGeneration,
  });
  const database = { execute: jest.fn(), transaction: jest.fn() };
  bindCanonicalEvidenceOwner(() => database as unknown as SqlDatabase);
  const selectedAi = jest.fn(async () => {
    throw Error('No selection lookup');
  });
  const capability = createOwnedHealthPatternRoute({
    selectedAi,
    consent: { authorize: async () => 'authorized' },
    tools: syntheticHealthPatternTools(),
  });
  const store = createConversationSessions();
  const retire = jest.fn();
  try {
    const owner = await capability.acquire({
      isCurrent: () => true,
      signal: new AbortController().signal,
      retire,
      store,
    });
    if (!owner) throw Error('No admitted synthetic owner');
    expect(owner.ownsPresentation?.()).toBe(true);
    AppState.currentState = 'inactive';
    AppState.currentState = 'background';
    expect(owner.ownsPresentation?.()).toBe(true);
    expect(owner.isCurrent()).toBe(false);
    expect(await owner.confirm()).toBe(false);
    expect(nativeGeneration).toHaveBeenCalledTimes(1);
    expect(retire).not.toHaveBeenCalled();
    DeviceEventEmitter.emit('ConversationExecutionChanged', {
      kind: 'protectedData',
      available: false,
    });
    expect(retire).not.toHaveBeenCalled();
    expect(owner.ownsPresentation?.()).toBe(true);
    AppState.currentState = 'active';
    expect(owner.isCurrent()).toBe(false);
    expect(await owner.confirm()).toBe(false);
    DeviceEventEmitter.emit('ConversationExecutionChanged', {
      kind: 'protectedData',
      available: true,
    });
    expect(nativeGeneration).toHaveBeenCalledTimes(1);
    expect(owner.isCurrent()).toBe(true);
    expect(await owner.confirm()).toBe(true);
    expect(nativeGeneration).toHaveBeenCalledTimes(2);
    generation = 'bbbbbbbb-aaaa-aaaa-aaaa-bbbbbbbbbbbb';
    expect(await owner.confirm()).toBe(false);
    expect(owner.ownsPresentation?.()).toBe(true);
    expect(retire).not.toHaveBeenCalled();
    expect(await owner.confirm()).toBe(true);
    owner.dispose();
    expect(database.execute).not.toHaveBeenCalled();
    expect(database.transaction).not.toHaveBeenCalled();
    expect(selectedAi).not.toHaveBeenCalled();
  } finally {
    store.dispose();
    bindCanonicalEvidenceOwner(() => undefined);
    native.restore();
    AppState.currentState = original;
  }
});

test('a lost permission or protection aborts only its selected recommendation sender', async () => {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const store = createConversationSessions();
  const route = new AbortController();
  const session = new AbortController();
  const started = jest.fn();
  const settled = jest.fn();
  const launch = jest.fn(
    (_: unknown, { signal }: { signal: AbortSignal }) =>
      new Promise<{ status: 'cancelled' }>(resolve => {
        signal.addEventListener(
          'abort',
          () => resolve({ status: 'cancelled' }),
          {
            once: true,
          },
        );
        started();
      }),
  );
  jest
    .spyOn(store, 'sendQuickPrompt')
    .mockImplementation(async (_id, question, send) => {
      if (!send) throw Error('No selected recommendation sender');
      await send(question, [], session.signal, {
        onRetentionCandidate: jest.fn(),
      });
    });
  try {
    const question = '평일과 주말의 걸음 수가 달랐나요?';
    const turn = sendSelectedHealthPatternChoice(
      store,
      store.getSnapshot().activeId,
      {
        question: { question } as Parameters<
          typeof selectedHealthPatternTurn
        >[0]['question'],
        service: { launch } as unknown as Parameters<
          typeof selectedHealthPatternTurn
        >[0]['service'],
        isCurrent: () => true,
        present: () => '',
        settled,
      },
      route.signal,
    );
    expect(started).toHaveBeenCalledTimes(1);
    route.abort();
    await turn;
    expect(session.signal.aborted).toBe(false);
    expect(settled).not.toHaveBeenCalled();
  } finally {
    store.dispose();
    AppState.currentState = original;
  }
});
