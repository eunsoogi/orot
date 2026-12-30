import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { createChatGPTPlanProvider } from '@orot/provider-openai';
import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';
import { FakeBridge } from '../../../../../packages/provider-openai/__tests__/providerTestSupport';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import {
  textReply,
  toolReply,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { getRagConversationFailureCopy } from '../copy';
import { freshGuidedLookup, guidedReadOptions } from '../guidedLookupTask';
import { failureFromWorkflow } from '../outcome';
import { routes } from '../testSupport/orderedEvidenceAdapters';
import { evidenceWorkflow } from '../testSupport/streamedEvidenceFixture';

type Route = (typeof routes)[number];
type Reply =
  | LanguageModelResponse
  | 'malformed'
  | 'authentication'
  | 'outage'
  | 'throttle';
const name = 'local-health-context';
const call = (args: JsonObject) => ({
  id: 'synthetic-lookup',
  name,
  arguments: args,
});
const text: LanguageModelResponse = {
  text: 'This is only a synthetic completion.',
  toolCalls: [],
  finishReason: 'complete',
};
const duration = { mode: 'duration', recent: { count: 2, unit: 'weeks' } };
const invalid: readonly JsonObject[] = [
  { period: duration, days: 14 },
  { period: duration, unexpected: true },
  { period: duration, topics: ['invented'] },
  { period: { mode: 'duration', recent: { count: 2, unit: 'months' } } },
];

function adapter(route: Route, outputs: readonly Reply[]) {
  let calls = 0;
  const next = () => outputs[calls++]!;
  const nativeReply = () => {
    const value = next();
    if (typeof value === 'string')
      throw Error('Use a synthetic API transport fault');
    return value;
  };
  if (route === 'anthropic-api' || route === 'gemini-api') {
    const provider = createApiKeyLanguageModelProvider({
      descriptor: apiKeyProviderDescriptor(route)!,
      modelId: 'synthetic-model',
      catalogModel: {
        id: 'synthetic-model',
        displayName: 'Synthetic',
        reportOutputMaximum: 23_456,
      },
      modelDisplayName: 'Synthetic',
      requestKey: async () => 'synthetic-key',
      transport: async () => {
        const current = next();
        if (typeof current === 'string')
          return {
            status: {
              malformed: 200,
              authentication: 401,
              outage: 503,
              throttle: 429,
            }[current],
            json: { unexpected: 'synthetic-private-detail' },
          };
        return {
          status: 200,
          json: current.toolCalls[0]
            ? toolReply(route, current.toolCalls[0]).json
            : textReply(route, current.text),
        };
      },
    });
    return { provider, calls: () => calls };
  }
  if (route === 'ChatGPT') {
    const bridge = new FakeBridge(async (requestId, target) => {
      const current = nativeReply();
      target.emit({
        type: 'completed',
        requestId,
        text: current.text,
        toolCalls: current.toolCalls.map(tool => ({
          ...tool,
          arguments: JSON.stringify(tool.arguments),
        })),
      });
    });
    return {
      provider: createChatGPTPlanProvider({
        bridge,
        issuedClientID: 'synthetic',
        model: bridge.models[0]!,
      }),
      calls: () => calls,
    };
  }
  const bridge = new FakeNativeBridge();
  bridge.generate = async () => nativeReply();
  const provider = new AppleFoundationModelsProvider(
    bridge,
    route === 'Private Cloud Compute' ? 'private-cloud-compute' : 'on-device',
  );
  return { provider, calls: () => calls };
}

const proposal = (args: JsonObject): LanguageModelResponse => ({
  text: '',
  toolCalls: [call(args)],
  finishReason: 'tool_calls',
});

async function run(route: Route, outputs: readonly Reply[]) {
  const { provider, calls } = adapter(route, outputs);
  const selected = {
    ...provider,
    capabilities: {
      ...provider.capabilities,
      streaming: false,
      structuredOutputStreaming: false,
    },
    generate: provider.generate.bind(provider),
  };
  const { fresh, run: base } = evidenceWorkflow(
    selected,
    'direct',
    route !== 'Apple Intelligence',
  );
  const read = jest.fn();
  const health = createHealthContextTool(
    read,
    new LocalEvidenceReferenceRegistry(),
    'rag',
  );
  const workflow = {
    ...fresh.workflow,
    execution: {
      ...base.execution,
      allowedScope: { sourceKinds: ['personal_record'] as const },
    },
    tools: [health],
  };
  const task = freshGuidedLookup({ ...fresh, workflow });
  const result = await runMultiAgentWorkflow({
    ...base,
    ...workflow,
    ...guidedReadOptions(task, workflow),
    task,
    initialEvidence: { items: [], conflicts: [], coverage: [] },
  });
  expect(read).not.toHaveBeenCalled();
  expect(calls()).toBe(outputs.length);
  if (result.status === 'result')
    throw Error('Rejected proposal produced an answer');
  return { result, failure: failureFromWorkflow(result) };
}

describe.each(routes)('%s', route => {
  test.each(invalid.map(args => [args] as const))(
    'maps a rejected lookup to one safe message without another request (%j)',
    async args => {
      const { result, failure } = await run(route, [proposal(args)]);
      expect(result.status).toBe('invalid_output');
      expect(failure).toEqual({ status: 'failure', kind: 'validation_failed' });
      expect(getRagConversationFailureCopy('validation_failed')).toBe(
        '답변을 확인하지 못해 표시하지 않았어요. 질문을 바꾸거나 다시 시도해 주세요.',
      );
    },
  );

  test('maps a complete tool-less correction to the same missing-evidence message', async () => {
    const { result, failure } = await run(route, [
      proposal({ period: duration, detail: 'incorrect' }),
      text,
    ]);
    expect(result.status).toBe('unavailable');
    expect(failure).toEqual({
      status: 'failure',
      kind: 'required_evidence_tool_missing',
    });
    expect(
      getRagConversationFailureCopy('required_evidence_tool_missing'),
    ).toBe('답변에 필요한 자료를 확인하지 못했어요. 질문을 다시 보내 주세요.');
  });
});

describe.each(['anthropic-api', 'gemini-api'] as const)(
  '%s real error controls',
  route => {
    test.each([
      ['malformed', 'provider_response_malformed'],
      ['authentication', 'provider_authentication'],
      ['outage', 'provider_unavailable'],
      ['throttle', 'provider_rate_limited'],
    ] as const)(
      'a %s response during correction is not mistaken for missing evidence',
      async (response, kind) => {
        const { failure } = await run(route, [
          proposal({ period: duration, detail: 'incorrect' }),
          response,
        ]);
        expect(failure).toEqual({ status: 'failure', kind });
      },
    );
  },
);
