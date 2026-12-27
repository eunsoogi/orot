import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import type { LanguageModelRequest, ToolCall } from '@orot/model-runtime';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  streamFrame,
  streamKey,
  textReply,
  toolReply,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { streamFromReplies } from '../../../providers/apiKey/testSupport/streamFromReplies';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';

const reportMaximum = 12_345;
const terminalModes = [
  'complete',
  'limit-valid-looking',
  'malformed-complete',
  'refusal',
  'unknown-terminal',
  'mismatched-terminal',
] as const;
const lookup: ToolCall = {
  id: 'exact-synthetic-read',
  name: 'local-personal-records',
  arguments: { query: '최근 합성 검사 결과' },
};
const vendors = [
  'openai-api-responses',
  'anthropic-api',
  'gemini-api',
] as const;
connectResponsesAccount();

describe.each(vendors)('%s goes through selected stock Visit', vendor => {
  const modes =
    vendor === 'anthropic-api'
      ? [...terminalModes, 'explicit-context' as const]
      : terminalModes;
  test.each(modes)(
    'routes closed terminal %s and repeats only a cut reply',
    async mode => {
      const context = preparedContext();
      const final = successfulOutputs(
        context.initialEvidence,
        context.supplementalEvidence,
        context.evidence.batch,
      )[1]!;
      const text = mode === 'malformed-complete' ? '{' : final;
      const auth: LanguageModelRequest[] = [];
      let dispatched = 0;
      const send = () => {
        // The confirmation of an exact payload also covers its one repeat.
        expect(auth).toHaveLength(Math.min(dispatched + 1, 2));
        return ++dispatched;
      };
      const modelId =
        vendor === 'openai-api-responses'
          ? 'synthetic-responses'
          : 'selected-model';
      const provider =
        vendor === 'openai-api-responses'
          ? createOpenAiResponsesConversationProvider(
              modelId,
              (await voiceSettingsStore.accountStatus()).revision,
              async function* () {
                const index = send();
                const id = 'synthetic-terminal-' + index;
                yield { type: 'open' };
                yield streamFrame({
                  type: 'response.created',
                  response: { id },
                });
                if (index === 1) {
                  yield streamFrame({
                    type: 'response.completed',
                    response: {
                      id,
                      status: 'completed',
                      output: [
                        {
                          type: 'function_call',
                          status: 'completed',
                          call_id: lookup.id,
                          name: lookup.name,
                          arguments: JSON.stringify(lookup.arguments),
                        },
                      ],
                    },
                  });
                } else {
                  const limited =
                    mode === 'limit-valid-looking' ||
                    mode === 'unknown-terminal' ||
                    mode === 'mismatched-terminal';
                  const output = [
                    {
                      type: 'message',
                      role: 'assistant',
                      phase: 'final_answer',
                      status: 'completed',
                      content:
                        mode === 'refusal'
                          ? [
                              {
                                type: 'refusal',
                                refusal: 'Synthetic explicit refusal.',
                              },
                            ]
                          : [{ type: 'output_text', text }],
                    },
                  ];
                  yield streamFrame({
                    type: limited
                      ? 'response.incomplete'
                      : 'response.completed',
                    response: {
                      id:
                        mode === 'mismatched-terminal'
                          ? 'unrelated-terminal-owner'
                          : id,
                      status: limited ? 'incomplete' : 'completed',
                      output,
                      ...(limited
                        ? {
                            incomplete_details: {
                              reason:
                                mode === 'unknown-terminal'
                                  ? 'unexpected_reason'
                                  : 'max_output_tokens',
                            },
                          }
                        : {}),
                    },
                  });
                }
                yield { type: 'end' };
              },
            )!
          : createApiKeyLanguageModelProvider({
              descriptor: apiKeyProviderDescriptor(vendor)!,
              modelId,
              modelDisplayName: 'Synthetic dated provider',
              ...(vendor === 'anthropic-api'
                ? {
                    catalogModel: {
                      id: modelId,
                      displayName: 'Synthetic dated provider',
                      reportOutputMaximum: reportMaximum,
                    },
                    credentialCurrent: () => true,
                  }
                : {}),
              requestKey: async () => streamKey,
              streamTransport: streamFromReplies(async wire => {
                if (vendor === 'anthropic-api')
                  expect(JSON.parse(wire.body ?? '{}').max_tokens).toBe(
                    reportMaximum,
                  );
                const index = send();
                let json: unknown;
                if (index === 1) json = toolReply(vendor, lookup).json;
                else if (mode === 'explicit-context')
                  json = {
                    type: 'message',
                    stop_reason: 'model_context_window_exceeded',
                    content: [{ type: 'text', text }],
                  };
                else if (mode === 'limit-valid-looking')
                  json =
                    vendor === 'anthropic-api'
                      ? {
                          type: 'message',
                          stop_reason: 'max_tokens',
                          content: [{ type: 'text', text }],
                        }
                      : {
                          candidates: [
                            {
                              finishReason: 'MAX_TOKENS',
                              content: { parts: [{ text }] },
                            },
                          ],
                        };
                else if (mode === 'refusal')
                  json =
                    vendor === 'anthropic-api'
                      ? { type: 'message', stop_reason: 'refusal', content: [] }
                      : { candidates: [{ finishReason: 'SAFETY' }] };
                else
                  json = ['unknown-terminal', 'mismatched-terminal'].includes(
                    mode,
                  )
                    ? { candidates: [{ finishReason: 'SYNTHETIC_UNKNOWN' }] }
                    : textReply(vendor, text);
                return { status: 200, json };
              }),
            });
      const { selection, option } = selectedOption(provider);
      const result = await runVisitQuestionWorkflow({
        prepared: context,
        selection: { ...selection, modelId },
        providerOptions: [{ ...option, modelId, contextWindowTokens: 64000 }],
        recipient: 'synthetic-current-approved-account',
        directOverview: true,
        confirmConsent: async request => {
          auth.push(request.payload as LanguageModelRequest);
          return true;
        },
      });
      const k =
        'providerErrorCode' in result ? result.providerErrorCode : undefined;
      expect(auth).toHaveLength(2);
      if (vendor === 'anthropic-api')
        expect(auth.map(request => request.maxOutputTokens)).toEqual([
          reportMaximum,
          reportMaximum,
        ]);
      const cut = mode === 'limit-valid-looking' || mode === 'explicit-context';
      expect(dispatched).toBe(cut ? 3 : 2);
      expect(context.searchEvidence).toHaveBeenCalledTimes(1);
      if (mode === 'complete') expect(result.status).toBe('ready');
      else expect(result.status).not.toBe('ready');
      if (mode === 'refusal') expect(k).toBe('safety_refusal');
      if (
        [
          'malformed-complete',
          'unknown-terminal',
          'mismatched-terminal',
        ].includes(mode)
      )
        expect(k).toBe('malformed_response');
      if (mode === 'limit-valid-looking') expect(k).toBe('output_length_limit');
      if (mode === 'explicit-context') expect(k).toBe('context_limit');
    },
  );
});
