import { providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import { extractTranscriptRecap } from '../src/recap/extract';
import type { EvidenceSearchTool } from '../src/multiAgent/contracts';
import { extractionFixture, foundOutput, recapInput } from './recap-fixtures';

const toolCall = {
  text: '',
  toolCalls: [{ id: 'call-1', name: 'synthetic-transcript-read', arguments: { query: 'dose' } }],
  finishReason: 'tool_calls' as const,
};

function read(search: EvidenceSearchTool['search']): EvidenceSearchTool {
  return {
    id: 'synthetic-transcript-read',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read the selected transcript.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
      additionalProperties: false,
    },
    parseInput: (value) =>
      value && typeof value === 'object' && typeof (value as { query?: unknown }).query === 'string'
        ? { query: (value as { query: string }).query }
        : undefined,
    search,
  };
}

function setup(search: EvidenceSearchTool['search'], toolCalling = true) {
  const input = recapInput();
  const fixture = extractionFixture(input);
  const final = foundOutput(input);
  fixture.generate.mockImplementation(async (request: LanguageModelRequest) =>
    providerSuccess(
      request.tools?.length && !request.messages.some((message) => message.role === 'tool')
        ? toolCall
        : {
            text: JSON.stringify(final),
            toolCalls: [],
            finishReason: 'complete' as const,
            structuredOutput: final as never,
          },
    ),
  );
  fixture.options.provider = {
    ...fixture.options.provider,
    capabilities: { ...fixture.options.provider.capabilities, toolCalling },
  };
  return { ...fixture, input, tools: [read(search)] };
}

it('continues a chunk with a tool result and keeps the transcript validation', async () => {
  const { options, generate, tools, input } = setup(async (request) => ({
    items: [
      {
        sourceKind: 'personal_record',
        sourceId: input.recordingSourceId,
        sourceRevision: 'r',
        evidenceId: 'e1',
        evidenceRevision: '1',
        locator: { kind: 'local-evidence', token: 'e1' },
        effectiveTime: null,
        reviewState: 'unreviewed',
        content: 'Synthetic excerpt',
      },
    ],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: [input.recordingSourceId],
        gaps: [],
        truncated: false,
        resultLimit: request.resultLimit,
        returnedCount: 1,
      },
    ],
    conflicts: [],
  }));
  await expect(extractTranscriptRecap({ ...options, tools })).resolves.toMatchObject({
    status: 'result',
  });
  expect(generate).toHaveBeenCalledTimes(2);
  const continuation = generate.mock.calls[1]![0];
  expect(continuation.messages.slice(-2)).toEqual([
    { role: 'assistant', content: '', toolCalls: [toolCall.toolCalls[0]] },
    {
      role: 'tool',
      toolCallId: 'call-1',
      result: { excerpts: ['Synthetic excerpt'], truncated: false },
    },
  ]);
  // The tool exchange carries no source or evidence identifiers.
  expect(JSON.stringify(continuation.messages.slice(-1))).not.toContain(input.recordingSourceId);
});

it('a failed local read is a named gap; a declined read ends the recap', async () => {
  const failed = setup(async () => {
    throw new Error('Synthetic read failure.');
  });
  await expect(
    extractTranscriptRecap({ ...failed.options, tools: failed.tools }),
  ).resolves.toMatchObject({ status: 'result' });
  expect(failed.generate.mock.calls[1]![0].messages.at(-1)).toEqual({
    role: 'tool',
    toolCallId: 'call-1',
    result: { unavailable: true, excerpts: [] },
  });

  const declined = setup(async () => ({ status: 'consent_required' }));
  await expect(
    extractTranscriptRecap({ ...declined.options, tools: declined.tools }),
  ).resolves.toEqual({ status: 'consent_required' });
  expect(declined.generate).toHaveBeenCalledTimes(1);
});

it('offers tools only to a tool-calling model and within the model call budget', async () => {
  const search = jest.fn();
  const plain = setup(search, false);
  await extractTranscriptRecap({ ...plain.options, tools: plain.tools });
  expect(plain.generate.mock.calls[0]![0].tools).toBeUndefined();

  // One chunk and one model call: no room for a continuation.
  const bounded = setup(search);
  await expect(
    extractTranscriptRecap({
      ...bounded.options,
      tools: bounded.tools,
      execution: {
        ...bounded.options.execution,
        budget: { ...bounded.options.execution.budget, maxModelCalls: 1 },
      },
    }),
  ).resolves.toMatchObject({ status: 'result' });
  expect(bounded.generate.mock.calls[0]![0].tools).toBeUndefined();
  expect(search).not.toHaveBeenCalled();
});

it('rejects a call to a tool that was not offered', async () => {
  const { options, generate } = setup(async () => {
    throw new Error('unused');
  });
  generate.mockImplementation(async () => providerSuccess(toolCall));
  await expect(extractTranscriptRecap({ ...options, tools: [] })).resolves.toEqual({
    status: 'invalid_output',
  });
  expect(generate).toHaveBeenCalledTimes(1);
});

it.each([
  ['result', undefined, true],
  ['consent_required', undefined, false],
  ['invalid_output', { nope: 1 }, true],
  ['stale_source', undefined, true],
] as const)(
  'a recap that ends with %s ends its own signal, not the one of its caller',
  async (status, args, answered) => {
    const { options, generate, tools } = setup(async () => {
      if (answered) throw new Error('Synthetic read failure.');
      return { status: 'consent_required' };
    });
    if (args)
      generate.mockImplementation(async () =>
        providerSuccess({
          ...toolCall,
          toolCalls: [{ ...toolCall.toolCalls[0]!, arguments: args }],
        }),
      );
    const isCurrent = async () => status !== 'stale_source' || !generate.mock.calls.length;
    const caller = new AbortController();
    await expect(
      extractTranscriptRecap({ ...options, tools, isCurrent, signal: caller.signal }),
    ).resolves.toMatchObject({ status });
    const [, { signal }] = generate.mock.calls[0] as never as [unknown, { signal: AbortSignal }];
    expect(signal.aborted).toBe(true);
    expect(caller.signal.aborted).toBe(false);
  },
);

it.each([
  ['before the read', [true, false, false], [false, true, false]],
  ['after the read', [false, true, false], [false, false, true]],
  ['before and after it', [true, false, true, false], [false, true, false, true]],
])('marks only the request that it sends again: cut %s', async (_name, cuts, marks) => {
  const { options, generate, tools, consent } = setup(async () => ({
    items: [],
    conflicts: [],
    coverage: [],
  }));
  const reply = generate.getMockImplementation()!;
  const sent: { repeated: boolean; request: LanguageModelRequest }[] = [];
  options.provider = {
    ...options.provider,
    generate: async (request, execution) => {
      sent.push({ repeated: execution?.repeated === true, request });
      return cuts[sent.length - 1]
        ? providerSuccess({ text: '{', toolCalls: [], finishReason: 'length_limit' as const })
        : ((await reply(request)) as never);
    },
  };
  expect(await extractTranscriptRecap({ ...options, tools })).toMatchObject({ status: 'result' });
  expect(sent.map(({ repeated }) => repeated)).toEqual(marks);
  sent.forEach(({ repeated, request }, index) => {
    if (repeated) expect(request).toEqual(sent[index - 1]!.request);
  });
  expect(consent.authorize).toHaveBeenCalledTimes(sent.length);
});
