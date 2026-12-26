import {
  createConversationSummarizer,
  prepareConversationContext,
  type ConversationContextPorts,
} from '@orot/agent-runtime';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { conversationContextHistory } from '../conversationContextHistory';
import { createConversationContextPorts } from '../conversationContextPorts';
import { conversationContextRouteKey } from '../conversationContextRoute';
import type { SelectedAiResolution } from '../provider';
import {
  checkpointCount,
  sessionFixture,
  signal,
} from '../../../storage/testSupport/promptCheckpointSessions';

type Ready = Extract<SelectedAiResolution, { status: 'ready' }>;

function selected(providerId: string, modelId = 'synthetic-model'): Ready {
  return {
    status: 'ready',
    selection: { providerId, modelId },
    provider: { id: providerId },
    modelId,
    recipient: 'Synthetic recipient',
    remoteProcessing: true,
  } as unknown as Ready;
}

const credential = (epoch: string) => async () => ({
  epoch,
  isCurrent: () => true,
  subscribe: () => () => {},
});

test('every model has a route, and an unknown credential has none', async () => {
  for (const id of ['apple-foundation-models', 'apple-private-cloud-compute'])
    expect(await conversationContextRouteKey(selected(id))).toContain(id);
  expect(
    await conversationContextRouteKey(selected('gemini-api'), async () => null),
  ).toBeNull();
  expect(
    await conversationContextRouteKey(selected('synthetic-unknown')),
  ).toBeNull();
});

test('only a small declared window is part of the route', async () => {
  const key = (contextWindowTokens?: number) =>
    conversationContextRouteKey(
      { ...selected('gemini-api'), option: { contextWindowTokens } } as Ready,
      credential('epoch-1'),
    );
  expect(await key(4096)).toContain('"contextWindowTokens":4096');
  for (const larger of [8193, 200_000])
    expect(await key(larger)).toBe(await key());
});

test('a new key, provider or model produces a different route identity', async () => {
  const key = (providerId: string, epoch: string, model?: string) =>
    conversationContextRouteKey(selected(providerId, model), credential(epoch));
  const base = await key('gemini-api', 'epoch-1');
  expect(await key('gemini-api', 'epoch-2')).not.toBe(base);
  expect(await key('anthropic-api', 'epoch-1')).not.toBe(base);
  expect(await key('gemini-api', 'epoch-1', 'other-model')).not.toBe(base);
  expect(await key('gemini-api', 'epoch-1')).toBe(base);
});

async function longSession() {
  const fixture = await sessionFixture();
  for (let n = 1; n <= 20; n++) await fixture.append(`turn-${n}`, n);
  return fixture;
}

function portsFor(
  fixture: Awaited<ReturnType<typeof sessionFixture>>,
  routeKey: string,
  summarize: ConversationContextPorts['summarize'],
) {
  return createConversationContextPorts({
    storage: fixture.storage,
    session: fixture.session,
    routeKey,
    fits: context => JSON.stringify(context).length <= 1500,
    summarize,
  });
}

test('one summary is reused; a key change discards it and switching back does not reuse it', async () => {
  const fixture = await longSession();
  try {
    const summarize = jest.fn(async (input: { turns: readonly unknown[] }) => ({
      status: 'summary' as const,
      text: `Synthetic summary of ${input.turns.length}`,
    }));
    const keyA = 'route-gemini-epoch-1';
    const keyB = 'route-gemini-epoch-2';
    const run = (key: string) =>
      prepareConversationContext(portsFor(fixture, key, summarize), signal);

    expect(await run(keyA)).toMatchObject({ mode: 'compacted' });
    await fixture.append('turn-21', 21);
    expect(await run(keyA)).toMatchObject({ mode: 'checkpoint' });
    expect(summarize).toHaveBeenCalledTimes(1);

    expect(await run(keyB)).toMatchObject({ mode: 'compacted' });
    expect(await checkpointCount(fixture.fixture.database)).toBe(1);
    // Back to the old key: its checkpoint was discarded, not reused.
    expect(await run(keyA)).toMatchObject({ mode: 'compacted' });
    expect(summarize).toHaveBeenCalledTimes(3);
    expect(await checkpointCount(fixture.fixture.database)).toBe(1);
  } finally {
    fixture.fixture.close();
  }
});

test('a declined summary sends no provider request and keeps the verbatim tail with the omission notice', async () => {
  const fixture = await longSession();
  try {
    const provider = new InMemoryFakeLanguageModelProvider({
      id: 'gemini-api',
      capabilities: { streaming: false },
      response: { text: 'unused', toolCalls: [], finishReason: 'complete' },
    });
    const generate = jest.spyOn(provider, 'generate');
    const summarize = createConversationSummarizer({
      provider,
      execution: {
        operationRunId: 'synthetic-context-run',
        providerId: provider.id,
        modelId: 'synthetic-model',
        recipient: 'Synthetic recipient',
        remoteProcessing: true,
        allowedScope: { sourceKinds: [] },
        budget: {
          maxModelCalls: 1,
          maxToolCalls: 0,
          maxResearchCycles: 0,
          maxPayloadBytes: 64 * 1024,
          maxOutputTokens: 512,
          timeoutMs: 5000,
          maxEvidenceItems: 0,
        },
      },
      consent: { authorize: async () => 'renewal_required' },
    });
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(m =>
      jest.spyOn(console, m).mockImplementation(() => undefined),
    );
    const result = await prepareConversationContext(
      portsFor(fixture, 'route-gemini-epoch-1', summarize),
      signal,
    );
    expect(generate).not.toHaveBeenCalled();
    const history = conversationContextHistory(result);
    expect(history).toMatchObject({ omitted: true, summaryRequests: 1 });
    expect(history?.priorDialogueSummary).toBeUndefined();
    expect(history?.historicalDialogueParents.at(-1)?.id).toBe('turn-20');
    expect(history!.priorTurns.length).toBeGreaterThanOrEqual(4);
    expect(await checkpointCount(fixture.fixture.database)).toBe(0);
    for (const spy of logs) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  } finally {
    fixture.fixture.close();
  }
});

test('maps a reused summary and its verbatim tail without the omission notice', async () => {
  const fixture = await longSession();
  try {
    const summarize = async () => ({
      status: 'summary' as const,
      text: 'Synthetic summary.',
    });
    const ports = portsFor(fixture, 'route-a', summarize);
    const history = conversationContextHistory(
      await prepareConversationContext(ports, signal),
    );
    expect(history).toMatchObject({
      priorDialogueSummary: 'Synthetic summary.',
      omitted: false,
      summaryRequests: 1,
    });
    expect(history?.historicalDialogueParents.map(p => p.id)).toEqual([
      'turn-17',
      'turn-18',
      'turn-19',
      'turn-20',
    ]);
  } finally {
    fixture.fixture.close();
  }
});

test('a deleted tail turn makes the next request summarize again with the latest four remaining verbatim', async () => {
  const fixture = await longSession();
  try {
    const summarize = jest.fn(async (input: { turns: readonly unknown[] }) => ({
      status: 'summary' as const,
      text: `Synthetic summary of ${input.turns.length}`,
    }));
    const ports = portsFor(fixture, 'route-a', summarize);
    expect(await prepareConversationContext(ports, signal)).toMatchObject({
      mode: 'compacted',
    });
    await fixture.fixture.database.execute(
      "INSERT INTO conversation_deleted_artifacts VALUES ('turn-19')",
    );
    const history = conversationContextHistory(
      await prepareConversationContext(ports, signal),
    );
    // The stored checkpoint covered turn 16; it is summarized again so turn
    // 16 is sent verbatim among the latest four remaining turns.
    expect(history).toMatchObject({
      priorDialogueSummary: 'Synthetic summary of 15',
      omitted: false,
      summaryRequests: 1,
    });
    expect(history?.historicalDialogueParents.map(p => p.id)).toEqual([
      'turn-16',
      'turn-17',
      'turn-18',
      'turn-20',
    ]);
    expect(summarize).toHaveBeenCalledTimes(2);
  } finally {
    fixture.fixture.close();
  }
});
