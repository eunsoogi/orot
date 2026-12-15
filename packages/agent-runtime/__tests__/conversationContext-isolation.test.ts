import { AsyncLocalStorage } from 'node:async_hooks';
import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { registerConfigureHook, setContextVariable } from '@langchain/core/context';
import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons';
import { RunnableLambda } from '@langchain/core/runnables';
import { createConversationSummarizer, prepareConversationContext } from '../src';
import { syntheticPorts, syntheticStore, syntheticTurns } from './conversationContext-fixtures';
import { makeProvider } from './multiAgent-external-evidence-fixtures';

const signal = () => new AbortController().signal;

test('an authorization for one provider never dispatches to another provider', async () => {
  const { provider, generate } = makeProvider(['Synthetic summary.']);
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const summarize = createConversationSummarizer({
    provider: { ...provider, id: 'provider-b' },
    execution: {
      operationRunId: 'synthetic-context-run',
      providerId: 'provider-a',
      modelId: 'selected-model',
      recipient: 'selected-account',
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
    consent,
  });
  expect(await summarize({ turns: syntheticTurns(2) }, signal())).toEqual({ status: 'failed' });
  expect(consent.authorize).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

test.each(['prefix_changed', 'failed'] as const)(
  'a turn deleted while summarizing never returns in the %s fallback',
  async (outcome) => {
    const turns = syntheticTurns(20);
    let current = turns;
    const deleteTurn = (id: string) => {
      current = current.filter((turn) => turn.id !== id);
    };
    const { ports } = syntheticPorts(syntheticStore(turns), {
      budgetBytes: 2400,
      summarize: () => {
        deleteTurn('turn-16');
        deleteTurn('turn-19');
        return outcome === 'failed'
          ? { status: 'failed' }
          : { status: 'summary', text: 'Synthetic summary.' };
      },
    });
    ports.read = async () => ({ status: 'absent', turns: current });
    ports.publish = async () => 'prefix_changed';
    const result = await prepareConversationContext(ports, signal());
    expect(result.status).toBe('fallback');
    if (result.status !== 'fallback') return;
    const ids = result.context.turns.map((turn) => turn.id);
    expect(ids).not.toContain('turn-16');
    expect(ids).not.toContain('turn-19');
    expect(ids.at(-1)).toBe('turn-20');
  },
);

test('a turn deleted from the tail while summarizing is not sent with the new summary', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports } = syntheticPorts(store, { budgetBytes: 2400 });
  const read = ports.read;
  let deleted = false;
  ports.read = async (s) => {
    const value = await read(s);
    if (!deleted || value.status !== 'current') return value;
    return { ...value, tail: value.tail.filter((turn) => turn.id !== 'turn-19') };
  };
  const summarize = ports.summarize;
  ports.summarize = async (input, s) => {
    deleted = true;
    return summarize(input, s);
  };
  const result = await prepareConversationContext(ports, signal());
  expect(result).toMatchObject({ status: 'ready', mode: 'compacted' });
  if (result.status === 'ready')
    expect(result.context.turns.map((turn) => turn.id)).toEqual(['turn-17', 'turn-18', 'turn-20']);
});

class Recorder extends BaseCallbackHandler {
  name = 'synthetic-context-recorder';
  seen = new Set<string>();
  private scan(value: unknown) {
    const text = JSON.stringify(value) ?? '';
    for (const marker of ['Synthetic question', 'Summary of 16'])
      if (text.includes(marker)) this.seen.add(marker);
  }
  handleChainStart(_chain: unknown, inputs: unknown) {
    this.scan(inputs);
  }
  handleChainEnd(outputs: unknown) {
    this.scan(outputs);
  }
}

test('inherited callbacks never see turn text or the summary', async () => {
  const recorder = new Recorder();
  const key = 'synthetic-context-private-hook';
  registerConfigureHook({ contextVar: key, inheritable: true });
  AsyncLocalStorageProviderSingleton.initializeGlobalInstance(new AsyncLocalStorage());
  await AsyncLocalStorageProviderSingleton.runWithConfig({ callbacks: [recorder] }, async () => {
    setContextVariable(key, recorder);
    // Positive control: the ambient handler does observe an ordinary runnable.
    await RunnableLambda.from(async (x: string) => x).invoke('Synthetic question');
    expect([...recorder.seen]).toEqual(['Synthetic question']);
    recorder.seen.clear();
    const store = syntheticStore(syntheticTurns(20));
    const result = await prepareConversationContext(
      syntheticPorts(store, { budgetBytes: 2400 }).ports,
      signal(),
    );
    expect(result).toMatchObject({ mode: 'compacted' });
    expect([...recorder.seen]).toEqual([]);
  });
});
