import type { LanguageModelProvider } from '@orot/model-runtime';
import { DEFAULT_MULTI_AGENT_BUDGET } from '../src';
import type { TaskResponderContract, TaskResponderInput } from '../src/multiAgent/contracts';
import { buildTaskRequest } from '../src/multiAgent/requests';

test.each([true, false])(
  'stable research policy precedes changing capacity across requests (native tools: %s)',
  async (toolCalling) => {
    const generate = jest.fn();
    const provider: LanguageModelProvider = {
      kind: 'language-model',
      id: 'chatgpt-plan:synthetic',
      displayName: 'Synthetic model',
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        structuredOutput: false,
        toolCalling,
      },
      generate,
    };
    const body = [
      { role: 'user' as const, content: 'An older synthetic turn' },
      { role: 'user' as const, content: 'The exact synthetic question {untouched}' },
    ];
    const contract: TaskResponderContract<string> = {
      taskType: 'test',
      taskVersion: '1',
      systemPrompt: 'Use current evidence.',
      resultSchema: { type: 'string' },
      createMessages: () => body,
      validateResult: () => ({ status: 'valid', value: 'synthetic' }),
    };
    const research = {
      canRequestEvidence: true,
      allowedScope: { sourceKinds: ['personal_record'] as const },
      candidateTools: [
        {
          id: 'local-synthetic',
          sourceKind: 'personal_record' as const,
          execution: 'local_read_only' as const,
        },
      ],
      remainingModelCalls: 3,
      remainingToolCalls: 2,
      remainingResearchCycles: 1,
    } satisfies NonNullable<TaskResponderInput['research']>;
    const call = async (remainingModelCalls: number) => {
      const capacity = { ...research, remainingModelCalls };
      const result = await buildTaskRequest(
        provider,
        contract,
        {
          request: body.at(-1)!.content,
          evidence: { items: [], coverage: [], conflicts: [] },
          research: capacity,
        },
        DEFAULT_MULTI_AGENT_BUDGET,
      );
      if (result.status !== 'ready') throw new Error('Expected prepared request');
      const [system, ...messages] = result.request.messages;
      if (system?.role !== 'system' || typeof system.content !== 'string')
        throw new Error('Expected text policy');
      const suffix = '\nResearch planning capacity for this response: ' + JSON.stringify(capacity);
      expect(system.content.endsWith(suffix)).toBe(true);
      expect(messages.slice(0, body.length)).toEqual(body);
      return { prefix: system.content.slice(0, -suffix.length), messages, system };
    };
    const first = await call(3);
    const next = await call(2);
    expect(first.system.content).not.toBe(next.system.content);
    expect(first.prefix).toBe(next.prefix);
    expect(first.prefix).toContain('Planning capacity is not permission');
    expect(first.prefix).toContain(
      'When canRequestEvidence is false, do not request another search.',
    );
    expect(first.messages).toEqual(next.messages);
    expect(generate).not.toHaveBeenCalled();
  },
);

test('analysis with native tools keeps exact scope without repeating tool or citation metadata', async () => {
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'synthetic-native',
    displayName: 'Synthetic native',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    generate: jest.fn(),
  };
  const task: TaskResponderContract<string> = {
    taskType: 'test',
    taskVersion: '1',
    nativeToolResultMode: 'evidence_references',
    systemPrompt: 'Use current evidence.',
    resultSchema: { type: 'string' },
    createMessages: () => [{ role: 'user', content: 'Actual synthetic fact, evidence-1' }],
    validateResult: () => ({ status: 'valid', value: 'synthetic' }),
  };
  const input: TaskResponderInput = {
    request: 'Synthetic question',
    evidence: {
      items: [
        {
          sourceKind: 'personal_record',
          sourceId: 'local-source',
          sourceRevision: 'local-revision',
          evidenceId: 'evidence-1',
          evidenceRevision: 'exact-revision',
          locator: { kind: 'local-evidence', token: 'local-opaque-token' },
          effectiveTime: null,
          reviewState: 'unreviewed',
          content: 'Actual synthetic fact',
        },
      ],
      coverage: [],
      conflicts: [],
    },
    research: {
      canRequestEvidence: true,
      allowedScope: { sourceKinds: ['personal_record'], sourceIds: ['local-source'] },
      candidateTools: [
        {
          id: 'actual-native-tool',
          sourceKind: 'personal_record',
          execution: 'local_read_only',
        },
      ],
      remainingModelCalls: 2,
      remainingToolCalls: 1,
      remainingResearchCycles: 1,
    },
  };
  const build = (compact: boolean) =>
    buildTaskRequest(provider, task, input, {
      ...DEFAULT_MULTI_AGENT_BUDGET,
      ...(compact ? { contextProfile: 'analysis_8k' as const } : {}),
    });
  const ordinary = await build(false);
  const analysis = await build(true);
  if (ordinary.status !== 'ready' || analysis.status !== 'ready')
    throw new Error('Expected prepared requests.');
  const planner = (request: typeof analysis.request) => {
    const system = request.messages[0];
    if (system?.role !== 'system' || typeof system.content !== 'string')
      throw new Error('Expected text policy.');
    return JSON.parse(system.content.split('Research planning capacity for this response: ')[1]!);
  };
  const { candidateTools, ...scopeAndCapacity } = input.research!;
  expect(planner(analysis.request)).toEqual(scopeAndCapacity);
  expect(planner(ordinary.request)).toEqual({ ...scopeAndCapacity, candidateTools });
  expect(analysis.request.messages[1]).toEqual(ordinary.request.messages[1]);
  const citationMessage = analysis.request.messages[2];
  if (citationMessage?.role !== 'user') throw new Error('Expected text citations.');
  expect(citationMessage.content).toEqual(expect.stringContaining('["evidence-1"]'));
  expect(citationMessage.content).not.toEqual(expect.stringContaining('exact-revision'));
  // Text-transport response schema is still sent in full, not ignored by accounting.
  expect(analysis.request.messages.at(-1)).toEqual(ordinary.request.messages.at(-1));
  const correction = await buildTaskRequest(
    provider,
    task,
    input,
    { ...DEFAULT_MULTI_AGENT_BUDGET, contextProfile: 'analysis_8k' },
    'Revise the unsupported answer.',
    {
      text: '{"type":"result","value":"prior","citations":[]}',
      toolCalls: [],
      finishReason: 'complete',
    },
  );
  if (correction.status !== 'ready') throw new Error('Expected the final correction request.');
  const correctionPolicy = correction.request.messages[0];
  if (correctionPolicy?.role !== 'system' || typeof correctionPolicy.content !== 'string')
    throw new Error('Expected text policy.');
  expect(correctionPolicy.content).not.toContain('Call an available tool');
  expect(correctionPolicy.content).not.toContain('Research planning capacity');
  expect(correction.request.messages).toEqual(
    expect.arrayContaining([
      { role: 'assistant', content: '{"citations":[],"type":"result","value":"prior"}' },
      { role: 'user', content: 'Revise the unsupported answer.' },
    ]),
  );
  const findFormat = (messages: typeof analysis.request.messages) => {
    const prompt = messages.find(
      (message) =>
        message.role === 'user' &&
        typeof message.content === 'string' &&
        message.content.includes('"responseSchema"'),
    );
    if (prompt?.role !== 'user' || typeof prompt.content !== 'string')
      throw new Error('Expected the complete textual response schema.');
    return JSON.parse(prompt.content).responseSchema;
  };
  expect(findFormat(correction.request.messages)).toEqual(findFormat(analysis.request.messages));
  expect(provider.generate).not.toHaveBeenCalled();
});
