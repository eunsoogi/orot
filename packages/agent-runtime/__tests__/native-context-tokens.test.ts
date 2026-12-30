import type {
  ContextTokenPiece,
  LanguageModelProvider,
  LanguageModelRequest,
  NativeContextTokenCounter,
} from '@orot/model-runtime';
import * as analysis from '../src/multiAgent/analysisContextBudget';
import { DEFAULT_MULTI_AGENT_BUDGET } from '../src/multiAgent/contracts';
import { authorizeModelCall } from '../src/multiAgent/modelAuthorization';
import {
  NativeContextTokenMeter,
  fitsSelectedAnalysisContext,
} from '../src/multiAgent/nativeContextTokens';
import { makeProvider } from './multiAgent-external-evidence-fixtures';
import { nativeEmptyInstructions, nativeFixtures, nativeNoTools } from './nativeTokenFixtures';

const measured = new Map<string, number>(nativeFixtures.map(({ text, native }) => [text, native]));

/** Stands in for the Swift bridge: returns the host-measured native counts. */
function nativeCounter(): NativeContextTokenCounter & { countPieces: jest.Mock } {
  return {
    requestPieces: (request: LanguageModelRequest): ContextTokenPiece[] => [
      {
        kind: 'prompt',
        text: request.messages
          .map((message) =>
            message.role === 'tool' ? JSON.stringify(message.result) : String(message.content),
          )
          .join('\n'),
      },
      { kind: 'instructions', text: '' },
      { kind: 'tools', value: [] },
    ],
    countPieces: jest.fn(async (pieces: readonly ContextTokenPiece[]) =>
      pieces.map((piece) => {
        if (piece.kind === 'instructions') return nativeEmptyInstructions;
        if (piece.kind === 'tools') return nativeNoTools;
        const count = 'text' in piece ? measured.get(piece.text) : undefined;
        if (count === undefined) throw new Error('Unmeasured synthetic text.');
        return count;
      }),
    ),
  };
}

const execution = (contextWindowTokens: number, remoteProcessing = false) =>
  ({
    operationRunId: 'native-count-run',
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    recipient: 'synthetic-recipient',
    remoteProcessing,
    allowedScope: { sourceKinds: [] },
    budget: {
      ...DEFAULT_MULTI_AGENT_BUDGET,
      executionLimits: 'unbounded',
      contextProfile: 'analysis_8k',
      contextWindowTokens,
      nativeContextAdmission: true,
    },
  }) as const;

function provider(counter?: NativeContextTokenCounter): LanguageModelProvider {
  const base = makeProvider([]).provider;
  return counter ? Object.assign(base, { contextTokenCounter: counter }) : base;
}

const request = (text: string): LanguageModelRequest => ({
  messages: [{ role: 'user', content: text }],
  maxOutputTokens: 1024,
});

/** Same occupancy the Swift check computes: prompt, instructions, tools, output and 256. */
const sendTimeFits = (native: number, window: number) =>
  native + nativeEmptyInstructions + nativeNoTools + 1024 + 256 <= window;

afterEach(() => jest.restoreAllMocks());

test.each(nativeFixtures)(
  'packs $name with the count the send-time check computes, not the estimate',
  async ({ text, native }) => {
    const estimate = jest.spyOn(analysis, 'fitsAnalysisContext');
    for (const window of [native + 1326, native + 1327, 2048, 8192]) {
      const decided = await fitsSelectedAnalysisContext(
        provider(nativeCounter()),
        execution(window),
        request(text),
        window,
      );
      expect(decided).toBe(sendTimeFits(native, Math.min(window, 8192)));
    }
    expect(estimate).not.toHaveBeenCalled();
  },
);

test('admits Korean history the estimate refuses and refuses a table the estimate admits', async () => {
  const history = request(nativeFixtures[4].text);
  const table = request(nativeFixtures[5].text);
  expect(analysis.fitsAnalysisContext(history, 6144, 6144)).toBe(false);
  await expect(
    fitsSelectedAnalysisContext(provider(nativeCounter()), execution(6144), history, 6144),
  ).resolves.toBe(true);
  expect(analysis.fitsAnalysisContext(table, 5120, 5120)).toBe(true);
  await expect(
    fitsSelectedAnalysisContext(provider(nativeCounter()), execution(5120), table, 5120),
  ).resolves.toBe(false);
});

test('counts unchanged instructions and tools once, and a repeated request not at all', async () => {
  const counter = nativeCounter();
  const selected = provider(counter);
  for (const fixture of nativeFixtures.slice(0, 3))
    await fitsSelectedAnalysisContext(selected, execution(8192), request(fixture.text), 8192);
  await fitsSelectedAnalysisContext(
    selected,
    execution(8192),
    request(nativeFixtures[0].text),
    8192,
  );
  const batches = counter.countPieces.mock.calls.map(([pieces]) =>
    (pieces as ContextTokenPiece[]).map((piece) => piece.kind),
  );
  expect(batches).toEqual([['prompt', 'instructions', 'tools'], ['prompt'], ['prompt']]);
});

test('keeps the estimate where native counts are unavailable', async () => {
  const text = nativeFixtures[4].text;
  const failing = nativeCounter();
  failing.countPieces.mockRejectedValue(new Error('unavailable'));
  const cases = [
    [provider(), execution(8192)],
    [provider(failing), execution(8192)],
    [
      provider(nativeCounter()),
      {
        ...execution(8192),
        budget: { ...execution(8192).budget, nativeContextAdmission: undefined },
      },
    ],
  ] as const;
  for (const [selected, identity] of cases) {
    const estimate = jest.spyOn(analysis, 'fitsAnalysisContext');
    await expect(
      fitsSelectedAnalysisContext(selected, identity, request(text), 8192),
    ).resolves.toBe(analysis.fitsAnalysisContext(request(text), undefined, 8192));
    expect(estimate).toHaveBeenCalledWith(request(text), undefined, 8192);
    estimate.mockRestore();
  }
});

test('uses a routed estimate when measured admission is undeclared, and uses the meter when declared regardless of location', async () => {
  const counter = nativeCounter();
  const selected = provider(counter);
  const payload = request('가'.repeat(4_000));
  const remoteUnmeasured = {
    ...execution(32_000, true),
    budget: { ...execution(32_000, true).budget, nativeContextAdmission: undefined },
  };
  expect(analysis.fitsAnalysisContext(payload)).toBe(false);
  await expect(
    fitsSelectedAnalysisContext(selected, remoteUnmeasured, payload, 32_000),
  ).resolves.toBe(true);
  await expect(
    fitsSelectedAnalysisContext(selected, remoteUnmeasured, payload, 5_500),
  ).resolves.toBe(false);
  expect(counter.countPieces).not.toHaveBeenCalled();

  const remoteMeasured = execution(8192, true);
  await expect(
    fitsSelectedAnalysisContext(selected, remoteMeasured, request(nativeFixtures[4].text), 8192),
  ).resolves.toBe(true);
  expect(counter.countPieces).toHaveBeenCalledTimes(1);
});

/** One token per piece: instructions, tools and every prompt cost 1. */
function unitCounter() {
  return {
    requestPieces: nativeCounter().requestPieces,
    countPieces: jest.fn(async (pieces: readonly ContextTokenPiece[]) => pieces.map(() => 1)),
  };
}

test('never evicts a piece the current request needs when the cache is full', async () => {
  const counter = unitCounter();
  const selected = provider(counter);
  const estimate = jest.spyOn(analysis, 'fitsAnalysisContext');
  const hangul = { ...request('가'.repeat(2000)), maxOutputTokens: 512 };
  for (let index = 0; index < 255; index++)
    await fitsSelectedAnalysisContext(selected, execution(4096), request(String(index)), 4096);
  await expect(fitsSelectedAnalysisContext(selected, execution(4096), hangul, 4096)).resolves.toBe(
    true,
  );
  expect(estimate).not.toHaveBeenCalled();
});

test('shares one in-flight count between concurrent identical requests', async () => {
  const counter = unitCounter();
  const meter = new NativeContextTokenMeter(counter);
  const same = request(nativeFixtures[0].text);
  await expect(
    Promise.all([meter.requestTokens(same), meter.requestTokens(same)]),
  ).resolves.toEqual([3, 3]);
  expect(counter.countPieces).toHaveBeenCalledTimes(1);
});

test('refuses a natively overflowing request before dispatch, and defers to main without a count', async () => {
  const signal = new AbortController().signal;
  const table = request(nativeFixtures[5].text);
  const failing = nativeCounter();
  failing.countPieces.mockRejectedValue(new Error('unavailable'));
  for (const [counter, status] of [
    [nativeCounter(), 'budget_exceeded'],
    [failing, 'authorized'],
  ] as const) {
    const authorize = jest.fn(async () => 'authorized' as const);
    const grant = await authorizeModelCall(
      table,
      execution(5120),
      { authorize },
      signal,
      provider(counter),
    );
    expect(grant.status).toBe(status);
    // A local route needs no outbound consent; only the grant status differs.
    expect(authorize).not.toHaveBeenCalled();
  }
});

test('bounds the size of new prompt text without asking the model', async () => {
  const counter = nativeCounter();
  const meter = new NativeContextTokenMeter(counter);
  const [known, added] = nativeFixtures.map(({ text }): ContextTokenPiece => ({
    kind: 'prompt',
    text,
  }));
  await meter.count([known!]);
  expect(meter.ceiling([known!])).toBe(nativeFixtures[0].native);
  expect(meter.ceiling([known!, added!])).toBeGreaterThanOrEqual(
    nativeFixtures[0].native + nativeFixtures[1].native,
  );
  // The size of new instructions or declarations is not known from their text.
  expect(meter.ceiling([known!, { kind: 'instructions', text: 'new' }])).toBeUndefined();
  expect(counter.countPieces).toHaveBeenCalledTimes(1);
});
