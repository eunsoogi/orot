import { nativeToolParameterSchema } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { publicSearchToolDefinitions } from '../../aiFeatures/integration/publicSearchToolDefinitions';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { openAiResponsesTextWire } from '../../providers/openAiResponses/openAiResponsesTextWire';
import { prepareRequest } from '../../../../../packages/provider-openai/src/request-mapper';
import { conversationToolDescriptions } from '../conversationToolDeclarations';
import { stockToolDefinitions } from '../offeredToolCompletion';

const definitions = [...stockToolDefinitions, ...publicSearchToolDefinitions];
const request: LanguageModelRequest = {
  messages: [{ role: 'user', content: 'A synthetic question.' }],
  tools: definitions.map(({ id, description, inputSchema }) => ({
    name: id,
    description,
    inputSchema: nativeToolParameterSchema(inputSchema),
  })),
};
type Sent = { name: string; description?: string };
const body = (sent: { body?: string }) => JSON.parse(sent.body!);

/** What each provider would send. Nothing leaves the process. */
const wires: Readonly<Record<string, () => readonly Sent[]>> = {
  'on-device': () => serializeAppleRequest(request).nativeTools,
  'chatgpt-plan': () => {
    const prepared = prepareRequest('gpt-synthetic', request);
    if (!prepared.ok) throw new Error('The synthetic request was refused.');
    return prepared.value.tools as readonly Sent[];
  },
  'openai-responses': () =>
    body(openAiResponsesTextWire.request('key', 'gpt-5', request)).tools,
  ...Object.fromEntries(
    apiKeyProviders.map(({ id, wire }) => [
      id,
      () => {
        const { tools } = body(
          wire.generateRequest(
            'synthetic-key',
            'synthetic',
            id === 'anthropic-api'
              ? { ...request, maxOutputTokens: 23_456 }
              : request,
          ),
        );
        return tools[0].functionDeclarations ?? tools;
      },
    ]),
  ),
};

test.each(Object.keys(wires))(
  '%s receives the one shared description of every tool',
  provider => {
    expect(
      Object.fromEntries(
        wires[provider]!().map(tool => [tool.name, tool.description]),
      ),
    ).toEqual(conversationToolDescriptions);
  },
);

test('every description is one short sentence', () => {
  for (const [id, text] of Object.entries(conversationToolDescriptions)) {
    expect([id, text.length <= 160]).toEqual([id, true]);
    expect([id, text.match(/[.!?](?:\s|$)/gu)]).toEqual([id, ['.']]);
  }
});
