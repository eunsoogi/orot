import { bindModelToolOfferMessage } from '../src/multiAgent/modelToolOffers';
import { journaledModelCall } from '../src/multiAgent/journaledModelCall';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

// Crash boundary: durable model result exists, but graph state still precedes the model node.
test('completed journal replay restores the charged successor without another provider call', async () => {
  const { provider, generate } = makeProvider(['synthetic result']);
  const { journal, records } = operationJournalFixture();
  const options = { ...workflowOptions(provider, {} as never), operationJournal: journal };
  const makeContext = () =>
    ({
      options,
      signal: new AbortController().signal,
      currentEvidence: { items: [] },
      activeModelOperation: { operationKey: 'model', callIndex: 0 },
      midTurnSteeringBudget: { available: true, used: false },
    }) as unknown as RuntimeContext<unknown>;
  const context = makeContext();
  // A live reservation is durably claimed before transport; model returns the successor.
  generate.mockImplementationOnce(async () => {
    context.midTurnSteeringBudget!.used = true;
    return {
      ok: true,
      value: { text: 'synthetic result', toolCalls: [], finishReason: 'complete' },
    };
  });
  const request = { messages: [{ role: 'user' as const, content: 'synthetic input' }] };
  const consent = { authorize: async () => 'authorized' as const };
  const outcome = await journaledModelCall(context, request, consent);
  const row = records.get('model:call-1')!.state;
  expect(row.status).toBe('completed');
  if (row.status === 'completed') expect(JSON.parse(row.result).liveSteeringReserved).toBe(true);
  const replay = makeContext();
  expect(replay.midTurnSteeringBudget!.used).toBe(false);
  expect(await journaledModelCall(replay, request, consent)).toMatchObject(outcome!);
  expect(replay.midTurnSteeringBudget!.used).toBe(true);
  expect(generate).toHaveBeenCalledTimes(1);
});

test.each([true, false])(
  'completed scout checks the offer again after journal load (live=%s)',
  async (staysLive) => {
    const toolId = 'europe-pmc-publication-search';
    const { provider, generate } = makeProvider([JSON.stringify({ tool: toolId })]);
    const { journal, records } = operationJournalFixture();
    let live = true;
    const dispatch = jest.fn();
    const options = {
      ...workflowOptions(provider, {} as never),
      tools: [{ id: toolId, execution: 'external_read_only' }],
      operationJournal: journal,
      refreshExternalToolOffers: async () => new Map([[toolId, () => live]]),
    };
    const makeContext = () =>
      ({
        options,
        signal: new AbortController().signal,
        currentEvidence: { items: [] },
        activeModelOperation: { operationKey: 'scout', callIndex: 0 },
      }) as unknown as RuntimeContext<unknown>;
    const request = { messages: [{ role: 'system' as const, content: toolId }] };
    bindModelToolOfferMessage(request, [toolId], (names) => names.join(','));
    const consent = { authorize: async () => 'authorized' as const };
    const original = await journaledModelCall(makeContext(), request, consent);
    expect(original).toMatchObject({ status: 'response' });
    const saved = records.get('scout:call-1')!.state;
    expect(saved.status).toBe('completed');
    const load = journal.loadOrCreate.bind(journal);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let loaded!: () => void;
    const entered = new Promise<void>((resolve) => {
      loaded = resolve;
    });
    journal.loadOrCreate = async (identity) => {
      const row = await load(identity);
      expect(row).toBe(saved);
      loaded();
      await held;
      return row;
    };
    const pending = journaledModelCall(makeContext(), request, consent).then((outcome) => {
      if (outcome?.status === 'response') dispatch(outcome.response);
      return outcome;
    });
    await entered;
    live = staysLive;
    release();
    const replay = await pending;
    if (staysLive) expect(replay).toMatchObject(original!);
    else expect(replay).toEqual({ status: 'consent_required' });
    expect(dispatch).toHaveBeenCalledTimes(staysLive ? 1 : 0);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(records.get('scout:call-1')!.state).toBe(saved);
  },
);
