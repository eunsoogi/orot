import { providerSuccess, type LanguageModelResponse } from '@orot/model-runtime';
import { runMultiAgentWorkflow } from '../src';
import type { EvidenceSearchTool } from '../src';
import { referencesFromBatch } from '../src/multiAgent/evidence';
import { selectNativeCall } from '../src/multiAgent/nativeReadSelection';
import { boundedSearchFixture } from './multiAgent-standard-search-fixtures';

const read = (
  id: string,
  sourceKind: EvidenceSearchTool['sourceKind'] = 'personal_record',
  execution: EvidenceSearchTool['execution'] = 'local_read_only',
) =>
  ({
    id,
    sourceKind,
    execution,
    parseInput: (value: { query?: unknown }) =>
      typeof value.query === 'string' ? { query: value.query } : undefined,
  }) as unknown as EvidenceSearchTool;
const reads = [read('records'), read('memory', 'reviewed_memory')];
const reply = (...calls: [name: string, id: string, query?: unknown][]): LanguageModelResponse => ({
  text: '',
  finishReason: 'tool_calls',
  toolCalls: calls.map(([name, id, query]) => ({ name, id, arguments: { query } })),
});

test.each([
  ['the first valid read', reply(['records', 'a', 'x'], ['memory', 'b', 'y']), 'a'],
  ['the valid read after an invalid one', reply(['records', 'a'], ['memory', 'b', 'y']), 'b'],
  ['the first read when none is valid', reply(['records', 'a'], ['memory', 'b']), 'a'],
])('selects %s', (_name, response, id) => {
  const selected = selectNativeCall(response, reads, undefined);
  expect(selected).toMatchObject({ call: { id }, ambiguous: false });
});

test('selects only a read of the evidence kind that is still required', () => {
  const response = reply(['records', 'a', 'x'], ['memory', 'b', 'y']);
  expect(selectNativeCall(response, reads, 'reviewed_memory').call?.id).toBe('b');
});

test.each([
  ['an action or unoffered name', reply(['records', 'a', 'x'], ['save_record', 'b', 'y']), reads],
  ['one identity used twice', reply(['records', 'a', 'x'], ['memory', 'a', 'y']), reads],
  [
    'a read that sends data out',
    reply(['records', 'a', 'x'], ['papers', 'b', 'y']),
    [...reads, read('papers', 'external_medical', 'external' as never)],
  ],
])('stays ambiguous beside %s', (_name, response, offered) => {
  expect(selectNativeCall(response, offered, undefined).ambiguous).toBe(true);
});

const declared = [
  { id: 'bookmark', result: { status: 'nothing_to_act_on', reason: 'no_answer' } },
] as unknown as Parameters<typeof selectNativeCall>[3];

test.each([
  ['a read over it', reply(['bookmark', 'a'], ['memory', 'b', 'y']), 'b'],
  [
    'its first call when nothing else is requested',
    reply(['bookmark', 'a'], ['bookmark', 'b']),
    'a',
  ],
])('with a tool that only answers a declared result, selects %s', (_name, response, id) => {
  const selected = selectNativeCall(response, reads, undefined, declared);
  expect(selected).toMatchObject({ call: { id }, ambiguous: false });
});

test('stays ambiguous when an action comes with a declared result', () => {
  const response = reply(['bookmark', 'a'], ['save_record', 'b', 'y']);
  expect(selectNativeCall(response, reads, undefined, declared).ambiguous).toBe(true);
});

async function runWithReadsPerReply(count: 1 | 2, maxToolCalls: number) {
  const run = boundedSearchFixture(true);
  const { execution, provider, tools } = run.options;
  const evidence = await run.search();
  run.search.mockClear();
  // Each read finds another record, so no read ends the run as a duplicate.
  run.search.mockImplementation(async () => {
    const suffix = `-${run.search.mock.calls.length}`;
    return {
      ...evidence,
      items: evidence.items.map((item) => ({
        ...item,
        sourceId: item.sourceId + suffix,
        evidenceId: item.evidenceId + suffix,
      })),
      coverage: evidence.coverage.map((row) => ({
        ...row,
        searchedSourceIds: row.searchedSourceIds.map((id) => id + suffix),
      })),
    };
  });
  let turn = 0;
  const result = await runMultiAgentWorkflow({
    ...run.options,
    execution: {
      ...execution,
      budget: { ...execution.budget, maxToolCalls, maxModelCalls: maxToolCalls + 1 },
    },
    provider: {
      ...provider,
      async generate(request) {
        turn += 1;
        if (request.tools?.length && request.toolChoice !== 'none')
          return providerSuccess(
            reply(
              ...([
                [tools[0]!.id, `first-${turn}`, `synthetic ${turn}`],
                [tools[0]!.id, `second-${turn}`, `other ${turn}`],
              ].slice(0, count) as [string, string, string][]),
            ),
          );
        return providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: { summary: 'Bounded result.' },
            citations: referencesFromBatch(await run.search.mock.results[0]!.value),
          }),
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      },
    },
  });
  return { status: result.status, reads: run.search.mock.calls.length, modelCalls: turn };
}

test.each([1, 2, 3])(
  'replies of two reads reach an answer within a limit of %i reads, as single reads do',
  async (maxToolCalls) => {
    const paired = await runWithReadsPerReply(2, maxToolCalls);
    expect(paired).toEqual(await runWithReadsPerReply(1, maxToolCalls));
    expect(paired.status).toBe('result');
    expect(paired.reads).toBe(maxToolCalls);
  },
);
