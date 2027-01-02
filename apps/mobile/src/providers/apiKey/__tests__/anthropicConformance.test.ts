import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import { anthropicMessagesWire as wire } from '../anthropicMessagesWire';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { isRecord } from '../wireJson';
import {
  jsonBody,
  syntheticAnthropicKey as key,
  syntheticApiHttp,
} from '../testSupport/syntheticApiHttp';
import { visitQuestionResultSchema } from '../../../agent/visitQuestions/taskPrompt';
import { conversationResultSchema } from '../../../ragConversation/literatureSchema';
import { taskCitationSchema } from '../../../../../../packages/agent-runtime/src/multiAgent/citationSchema';

/** Rules quoted from https://platform.claude.com/docs/en/build-with-claude/structured-outputs:
 * "Array `minItems` (only values 0 and 1 supported)"; not supported: "Numerical
 * constraints (such as `minimum`, `maximum`, `multipleOf`)", "String constraints
 * (`minLength`, `maxLength`)", "Array constraints beyond `minItems` of 0 or 1",
 * "`oneOf` (use `anyOf` instead)", "`additionalProperties` set to anything other than
 * `false`". "If you use an unsupported feature, you'll receive a 400 error". */
function documentedViolations(node: unknown, path = '$'): string[] {
  if (Array.isArray(node))
    return node.flatMap((item, index) =>
      documentedViolations(item, `${path}[${index}]`),
    );
  if (!isRecord(node)) return [];
  const found: string[] = [];
  for (const keyword of [
    'minimum',
    'maximum',
    'multipleOf',
    'minLength',
    'maxLength',
    'maxItems',
    'uniqueItems',
    'oneOf',
  ])
    if (keyword in node) found.push(`${path}.${keyword}`);
  if (typeof node.minItems === 'number' && node.minItems > 1)
    found.push(`${path}.minItems=${node.minItems}`);
  if ('additionalProperties' in node && node.additionalProperties !== false)
    found.push(`${path}.additionalProperties`);
  if (node.type === 'object' && node.additionalProperties !== false)
    found.push(`${path} object without additionalProperties:false`);
  for (const [name, child] of Object.entries(node))
    if (name !== 'enum' && name !== 'const')
      found.push(...documentedViolations(child, `${path}.${name}`));
  return found;
}

const appSchemas: Record<string, JsonObject> = {
  visitQuestions: visitQuestionResultSchema,
  conversation: conversationResultSchema,
  emptyCitations: {
    type: 'object',
    properties: { citations: taskCitationSchema([]) },
  },
  requireAllCitations: {
    type: 'object',
    properties: {
      citations: taskCitationSchema(['e1', 'e2', 'e3'], true),
    },
  },
};

describe('Claude structured outputs follow the documented schema subset', () => {
  it.each(Object.keys(appSchemas))(
    'sends the %s app schema without unsupported constraints',
    name => {
      const schema = appSchemas[name]!;
      expect(documentedViolations(schema).length).toBeGreaterThan(0);
      const body = jsonBody(
        wire.generateRequest(key, 'claude-synthetic', {
          maxOutputTokens: 23456,
          messages: [{ role: 'user', content: 'Q' }],
          responseFormat: { name, schema },
        }),
      ) as { output_config: { format: { schema: unknown } } };
      expect(documentedViolations(body.output_config.format.schema)).toEqual(
        [],
      );
    },
  );

  it('keeps removed constraints by validating the response against the original schema', async () => {
    const schema: JsonObject = {
      type: 'object',
      additionalProperties: false,
      required: ['ids'],
      properties: {
        ids: { type: 'array', maxItems: 3, items: { type: 'string' } },
      },
    };
    const reply = (ids: string[]) => ({
      status: 200,
      json: {
        type: 'message',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify({ ids }) }],
      },
    });
    const http = syntheticApiHttp(reply(['a', 'b', 'c', 'd']), reply(['a']));
    const provider = createApiKeyLanguageModelProvider({
      descriptor: apiKeyProviders[0]!,
      modelId: 'claude-synthetic',
      catalogModel: {
        id: 'claude-synthetic',
        displayName: 'Claude Synthetic',
        reportOutputMaximum: 23456,
      },
      modelDisplayName: 'Claude Synthetic',
      requestKey: async () => key,
      transport: http.transport,
    });
    const request: LanguageModelRequest = {
      messages: [{ role: 'user', content: 'Q' }],
      responseFormat: { name: 'ids', schema },
    };
    const tooMany = await provider.generate(request);
    expect(tooMany.ok).toBe(false);
    expect(!tooMany.ok && tooMany.error.code).toBe('malformed_response');
    const valid = await provider.generate(request);
    expect(valid.ok && valid.value.structuredOutput).toEqual({ ids: ['a'] });
  });

  it('turns oneOf into anyOf, which the page lists as the supported form', () => {
    const body = jsonBody(
      wire.generateRequest(key, 'claude-synthetic', {
        maxOutputTokens: 23456,
        messages: [{ role: 'user', content: 'Q' }],
        responseFormat: { name: 'q', schema: visitQuestionResultSchema },
      }),
    ) as { output_config: { format: { schema: Record<string, unknown> } } };
    const sent = body.output_config.format.schema;
    expect(sent.oneOf).toBeUndefined();
    expect(Array.isArray(sent.anyOf)).toBe(true);
  });
});

describe('Claude forced tool use follows define-tools', () => {
  // define-tools: on "Claude Fable 5.2, Claude Mythos 5.2, Claude Opus 5.5, Claude
  // Sonnet 5.5, Claude Fable 5.1, and Claude Mythos 5.1" "`any` and `tool` return a 400
  // error"; use "`auto` with strict tool use to guarantee schema-valid tool inputs".
  const required: LanguageModelRequest = {
    messages: [{ role: 'user', content: 'Q' }],
    tools: [
      {
        name: 'read_records',
        description: 'Synthetic tool.',
        inputSchema: {
          type: 'object',
          required: ['query'],
          properties: { query: { type: 'string', minLength: 2 } },
        },
      },
    ],
    toolChoice: 'required',
  };

  it('never sends `any` or `tool` and marks tools strict', () => {
    const body = jsonBody(
      wire.generateRequest(key, 'claude-synthetic', {
        ...required,
        maxOutputTokens: 23456,
      }),
    ) as {
      tool_choice: unknown;
      tools: { strict?: boolean; input_schema: unknown }[];
    };
    expect(body.tool_choice).toEqual({
      type: 'auto',
      disable_parallel_tool_use: true,
    });
    expect(body.tools[0]?.strict).toBe(true);
    expect(documentedViolations(body.tools[0]?.input_schema)).toEqual([]);
  });

  it('fails a required tool turn that came back without a tool call', () => {
    const result = wire.parseGenerate(
      {
        type: 'message',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'No tool.' }],
      },
      required,
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe('required_tool_missing');
  });

  it('rejects tool input that breaks a constraint stripped from the strict schema', async () => {
    const call = (query: string) => ({
      status: 200,
      json: {
        type: 'message',
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: 'read_records',
            input: { query },
          },
        ],
      },
    });
    const http = syntheticApiHttp(call('x'), call('xy'));
    const provider = createApiKeyLanguageModelProvider({
      descriptor: apiKeyProviders[0]!,
      modelId: 'claude-synthetic',
      catalogModel: {
        id: 'claude-synthetic',
        displayName: 'Claude Synthetic',
        reportOutputMaximum: 23456,
      },
      modelDisplayName: 'Claude Synthetic',
      requestKey: async () => key,
      transport: http.transport,
    });
    expect((await provider.generate(required)).ok).toBe(false);
    const valid = await provider.generate(required);
    expect(valid.ok && valid.value.toolCalls).toEqual([
      { id: 'toolu_1', name: 'read_records', arguments: { query: 'xy' } },
    ]);
  });
});
