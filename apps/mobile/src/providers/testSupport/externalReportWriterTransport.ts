import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type { ToolCall } from '@orot/model-runtime';
import type { ApiHttpRequest } from '../apiKey/apiKeyProviderTypes';
import { createApiKeyLanguageModelProvider } from '../apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import {
  streamFrame,
  streamKey,
  textFrames,
  textReply,
  toolReply,
} from '../apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../openAiResponses/openAiResponsesConversationAdapter';
import { responsesOmittedStatusTurn } from '../openAiResponses/testSupport/responsesToolTurn';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';

export const externalReportVendors = [
  'openai-api-responses',
  'anthropic-api',
  'gemini-api',
] as const;
type Vendor = (typeof externalReportVendors)[number];
type Reply =
  | { readonly text: string; readonly units: number }
  | {
      readonly tool: ToolCall;
      /** Only the Responses wire has this optional per-item field. */
      readonly omitsTerminalStatus?: boolean;
    };

export function externalReportTransport(
  vendor: Vendor,
  replies: readonly Reply[],
) {
  const observations: Array<{ max: unknown; limited: boolean }> = [];
  const modelId = 'synthetic-report-writer';
  function receive(request: ApiHttpRequest) {
    const wire = JSON.parse(request.body ?? '{}');
    const max =
      vendor === 'openai-api-responses'
        ? wire.max_output_tokens
        : vendor === 'anthropic-api'
          ? wire.max_tokens
          : wire.generationConfig?.maxOutputTokens;
    const reply = replies[observations.length];
    if (!reply) throw new Error('Unexpected extra report dispatch.');
    // Synthetic server cost, not a claim about an actual provider tokenizer.
    const limited =
      'units' in reply && typeof max === 'number' && max < reply.units;
    observations.push({ max, limited });
    return { reply, limited };
  }
  if (vendor === 'openai-api-responses') {
    jest
      .spyOn(voiceSettingsStore, 'accountRevisionMatches')
      .mockReturnValue(true);
    jest
      .spyOn(voiceSettingsStore, 'responsesCredentials')
      .mockResolvedValue(streamKey);
    jest.spyOn(apiCredentialMutation, 'capture').mockReturnValue(() => true);
    jest.spyOn(apiCredentialMutation, 'subscribe').mockReturnValue(() => {});
    const provider = createOpenAiResponsesConversationProvider(
      modelId,
      7,
      async function* (request) {
        const { reply, limited } = receive(request);
        const id = 'synthetic-reply-' + observations.length;
        if ('tool' in reply && reply.omitsTerminalStatus) {
          yield* responsesOmittedStatusTurn(id, reply.tool);
          return;
        }
        yield { type: 'open' };
        yield streamFrame({ type: 'response.created', response: { id } });
        yield streamFrame({
          type: limited ? 'response.incomplete' : 'response.completed',
          response: {
            id,
            status: limited ? 'incomplete' : 'completed',
            output:
              'tool' in reply
                ? [
                    {
                      type: 'function_call',
                      status: 'completed',
                      call_id: reply.tool.id,
                      name: reply.tool.name,
                      arguments: JSON.stringify(reply.tool.arguments),
                    },
                  ]
                : [
                    {
                      type: 'message',
                      role: 'assistant',
                      phase: 'final_answer',
                      status: 'completed',
                      content: [{ type: 'output_text', text: reply.text }],
                    },
                  ],
            ...(limited && {
              incomplete_details: { reason: 'max_output_tokens' },
            }),
          },
        });
        yield { type: 'end' };
      },
    );
    if (!provider)
      throw new Error('Expected locally witnessed synthetic account.');
    return { provider, modelId, observations };
  }
  const provider = createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor(vendor)!,
    catalogModel: {
      id: modelId,
      displayName: 'Synthetic report writer',
      reportOutputMaximum: syntheticClaudeMaximum,
    },
    credentialCurrent: () => true,
    modelId,
    modelDisplayName: 'Synthetic report writer',
    requestKey: async () => streamKey,
    transport: async request => {
      const { reply, limited } = receive(request);
      const json =
        'tool' in reply
          ? toolReply(vendor, reply.tool).json
          : limited
            ? vendor === 'anthropic-api'
              ? {
                  type: 'message',
                  stop_reason: 'max_tokens',
                  content: [{ type: 'text', text: reply.text }],
                }
              : {
                  candidates: [
                    {
                      finishReason: 'MAX_TOKENS',
                      content: { parts: [{ text: reply.text }] },
                    },
                  ],
                }
            : textReply(vendor, reply.text);
      return { status: 200, json };
    },
    streamTransport: async function* (request) {
      const { reply, limited } = receive(request);
      const frames =
        'tool' in reply
          ? toolReply(vendor, reply.tool).frames
          : textFrames(vendor, [reply.text], limited ? 'limited' : 'complete');
      yield { type: 'open' };
      for (const frame of frames) yield streamFrame(frame);
      yield { type: 'end' };
    },
  });
  return { provider, modelId, observations };
}

export const syntheticClaudeMaximum = 12_345;
const simulatedCost = 1536;
export const syntheticLongReport = (text: string) => ({
  text,
  units: simulatedCost,
});
export function syntheticReportAuthorization() {
  const authorized: OutboundProcessingRequest[] = [];
  return {
    authorized,
    authorize: async (request: OutboundProcessingRequest) => {
      authorized.push(request);
      return 'authorized' as const;
    },
  };
}
export function expectedDefaultReportWire(
  vendor: (typeof externalReportVendors)[number],
) {
  return {
    max: vendor === 'anthropic-api' ? syntheticClaudeMaximum : undefined,
    limited: false,
  };
}
export function expectProviderReportWriterMaximum(
  vendor: (typeof externalReportVendors)[number],
  request: OutboundProcessingRequest | undefined,
) {
  expect(request?.remoteProcessing).toBe(true);
  const expected = expectedDefaultReportWire(vendor).max;
  expect(Object.hasOwn(request!.payload, 'maxOutputTokens')).toBe(
    expected !== undefined,
  );
  if (expected !== undefined)
    expect(request?.payload).toMatchObject({ maxOutputTokens: expected });
}

/** Compare every actual wire and exact authorization, not only a final-looking response. */
export function expectReportStagesUsingProviderDefault({
  vendor,
  observations,
  authorized,
  phases,
}: {
  readonly vendor: Vendor;
  readonly observations: readonly { max: unknown; limited: boolean }[];
  readonly authorized: readonly OutboundProcessingRequest[];
  readonly phases: readonly {
    readonly offered: number;
    readonly required?: true;
  }[];
}) {
  expect(observations).toEqual(
    phases.map(() => expectedDefaultReportWire(vendor)),
  );
  expect(authorized).toHaveLength(phases.length);
  for (const [index, phase] of phases.entries()) {
    const approval = authorized[index];
    expectProviderReportWriterMaximum(vendor, approval);
    expect(approval?.payload.tools?.length ?? 0).toBe(phase.offered);
    expect(approval?.payload.toolChoice).toBe(
      phase.required ? 'required' : undefined,
    );
  }
}
