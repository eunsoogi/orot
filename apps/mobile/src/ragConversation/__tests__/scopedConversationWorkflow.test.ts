import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { ChatGPTPlanRequest } from '@orot/provider-openai';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { anthropicRequestBody } from '../../providers/apiKey/anthropicRequestBody';
import { geminiRequestBody } from '../../providers/apiKey/geminiRequestBody';
import { healthNumericOperationSchema } from '../../healthEvidence/healthContext/numericOperation';
import { healthContextToolDefinition } from '../../conversationTools/healthContextToolDefinition';
import { runRagConversationTurn } from '../service';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import { ordinaryMemoryPlanFixture } from '../testSupport/ordinaryMemoryPlanFixture';

const messagesModel = { id: 'synthetic', reportOutputMaximum: 23456 };
function messagesBody(request: LanguageModelRequest) {
  return anthropicRequestBody(messagesModel.id, {
    ...request,
    maxOutputTokens:
      request.maxOutputTokens ?? messagesModel.reportOutputMaximum,
  });
}
const reply = '안녕하세요.';
const result = response({
  type: 'result',
  value: { answerKind: 'conversation', answer: reply },
  citations: [],
});

function commonFixture() {
  const f = fixture();
  f.generate.mockReset().mockResolvedValue(result);
  return {
    ...f,
    options: {
      ...f.options,
      question: '안녕하세요',
      loadCurrentEvidence: async () => ({
        batch: { items: [], coverage: [], conflicts: [] },
        chunks: [],
      }),
    },
  };
}

type Options = ReturnType<typeof commonFixture>['options'];
type Provider = Options['workflow']['provider'];

async function run(
  options: Options,
  provider: Provider,
  remoteProcessing: boolean,
) {
  const outcome = await runRagConversationTurn({
    ...options,
    workflow: {
      ...options.workflow,
      execution: {
        ...options.workflow.execution,
        providerId: provider.id,
        remoteProcessing,
        ...(remoteProcessing
          ? {
              recipient: 'synthetic-remote',
              consentScope: {
                purpose: 'record_conversation',
                dataCategories: ['health_records'],
                policyVersion: 'test',
              },
            }
          : {}),
      },
      provider,
    },
  });
  if (outcome.status !== 'answer') throw Error(JSON.stringify(outcome));
  expect(outcome.answer).toBe(reply);
}

function planInstructions(request: ChatGPTPlanRequest) {
  return request.messages
    .flatMap(message =>
      'role' in message && message.role === 'system' ? [message.content] : [],
    )
    .join('\n');
}

test.each([false, true])(
  'five provider wires keep the same common blocks with health reader=%s',
  async health => {
    const f = commonFixture();
    const options: Options = health
      ? {
          ...f.options,
          workflow: {
            ...f.options.workflow,
            execution: {
              ...f.options.workflow.execution,
              allowedScope: { sourceKinds: ['personal_record'] },
            },
            tools: [
              {
                ...healthContextToolDefinition('rag'),
                parseInput: () => undefined,
                search: jest.fn(),
              },
            ],
          },
        }
      : f.options;
    const matched = ordinaryMemoryPlanFixture('not-offered', reply, 'omitted', {
      nominateWhenOffered: true,
    });
    await run(options, matched.provider, true);

    const serialize = [
      [
        APPLE_PROVIDER_ID,
        false,
        (request: LanguageModelRequest) =>
          serializeAppleRequest(request).instructions,
      ],
      [
        APPLE_PCC_PROVIDER_ID,
        true,
        (request: LanguageModelRequest) =>
          serializeAppleRequest(request).instructions,
      ],
      [
        'anthropic-api',
        true,
        (request: LanguageModelRequest) => {
          const system = messagesBody(request).system;
          return Array.isArray(system)
            ? system.map(block => block.text).join('\n')
            : system;
        },
      ],
      [
        'gemini-api',
        true,
        (request: LanguageModelRequest) =>
          geminiRequestBody(request).systemInstruction?.parts[0]?.text,
      ],
    ] as const;
    if (health) {
      const planTool = matched.requests
        .flatMap(request => request.tools ?? [])
        .find(tool => tool.name === healthContextToolDefinition('rag').id);
      expect(planTool?.parameters).toHaveProperty(
        'properties.numeric',
        healthNumericOperationSchema(),
      );
    }
    const normalize = (wire: string | undefined) => wire?.replace(/\s+/gu, ' ');
    const orderedWire =
      'For a result, write type first, then value with answerKind before answer.';
    const planWire = normalize(planInstructions(matched.requests[0]!))!;
    // Compare scoped task instructions independently of transport framing.
    // Ordered requests put their per-turn capacity after the stable system text.
    const framing =
      'When the supplied evidence supports the task, return type=result';
    const planning = 'Research planning capacity for this response: ';
    const common = (text: string) =>
      text
        .split(framing)[0]!
        .replace(orderedWire, '')
        .replace(/\s+/gu, ' ')
        .trim();
    expect(planWire).toContain(framing);
    expect(planWire).not.toContain(planning);
    expect(JSON.stringify(matched.requests[0]!.messages)).toContain(planning);
    expect(planWire).toContain(orderedWire);
    expect(planWire).toContain('Choose answerKind=conversation');
    expect(planWire).toContain('Resolve relative times');
    for (const [id, remoteProcessing, instructions] of serialize) {
      const capabilities = {
        ...options.workflow.provider.capabilities,
        toolCalling: health,
      };
      await run(
        options,
        { ...f.options.workflow.provider, id, capabilities },
        remoteProcessing,
      );
      const request = f.generate.mock.lastCall?.[0] as LanguageModelRequest;
      const system = request.messages.find(
        message => message.role === 'system',
      );
      if (system?.role !== 'system' || typeof system.content !== 'string')
        throw Error('Expected task instructions.');
      const text = normalize(system.content)!;
      expect(text).not.toContain(orderedWire);
      expect(text).toContain(framing);
      expect(common(planWire)).toContain(common(text));
      expect(JSON.stringify(request.messages)).toContain(planning);
      expect(normalize(instructions(request))).toContain(text);
      if (health) {
        const tool = request.tools?.find(
          item => item.name === healthContextToolDefinition('rag').id,
        );
        expect(tool?.inputSchema).toHaveProperty(
          'properties.numeric',
          healthNumericOperationSchema(),
        );
        if (id === APPLE_PROVIDER_ID || id === APPLE_PCC_PROVIDER_ID) {
          const schema = serializeAppleRequest(request).nativeTools.find(
            item => item.name === tool?.name,
          )?.parameters;
          expect(schema).toMatchObject({
            kind: 'object',
            properties: expect.arrayContaining([
              expect.objectContaining({
                name: 'numeric',
                optional: true,
                schema: expect.objectContaining({ kind: 'object' }),
              }),
            ]),
          });
        } else if (id === 'anthropic-api') {
          const wire = messagesBody(request).tools?.find(
            item => item.name === tool?.name,
          );
          expect(wire?.input_schema).toHaveProperty(
            'properties.numeric',
            healthNumericOperationSchema(),
          );
        } else {
          const wire = geminiRequestBody(
            request,
          ).tools?.[0]?.functionDeclarations.find(
            item => item.name === tool?.name,
          );
          expect(wire?.parametersJsonSchema).toHaveProperty(
            'properties.numeric',
            healthNumericOperationSchema(),
          );
        }
      }

      if (health) expect(text).toContain('Missing days are unknown, not zero');
      else expect(text).not.toContain('Missing days are unknown, not zero');
      expect(text).not.toContain('Use public-web-search');
      expect(text).not.toContain('For Europe PMC');
      const user = request.messages.find(message => message.role === 'user');
      if (user?.role !== 'user' || typeof user.content !== 'string')
        throw Error('Expected the serialized user request.');
      expect(user.content).not.toContain('answerRequirements');
      expect(user.content).not.toContain('temporalRequirements');
    }
  },
);
