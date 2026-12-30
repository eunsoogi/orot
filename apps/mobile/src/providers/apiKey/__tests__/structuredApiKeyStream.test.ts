import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiHttpRequest } from '../apiKeyProviderTypes';
import {
  streamCases,
  streamFrame,
  streamKey,
  streamRequest,
  textFrames,
} from '../testSupport/syntheticApiKeyStream';
import { jsonBody } from '../testSupport/syntheticApiHttp';

describe.each(streamCases)(
  'structured streaming for $id',
  ({ id, truncated }) => {
    const descriptor = apiKeyProviderDescriptor(id)!;
    const schema = {
      type: 'object',
      properties: { answer: { type: 'string' } },
      required: ['answer'],
      additionalProperties: false,
    };
    async function run(
      tail: string,
      limited = false,
      observe = false,
      frames?: readonly unknown[],
    ) {
      const sent: ApiHttpRequest[] = [];
      const provider = createApiKeyLanguageModelProvider({
        descriptor,
        modelId: 'synthetic-model',
        catalogModel: {
          id: 'synthetic-model',
          displayName: 'Synthetic',
          reportOutputMaximum: 23456,
        },
        modelDisplayName: 'Synthetic',
        requestKey: async () => streamKey,
        streamTransport: async function* (request) {
          sent.push(request);
          for (const part of frames ??
            textFrames(
              id,
              ['{"answer":', tail],
              limited ? 'limited' : 'complete',
            ))
            yield streamFrame(part);
          yield { type: 'end' };
        },
      });
      const events = [];
      for await (const event of provider.stream!(
        {
          ...streamRequest,
          responseFormat: { name: 'answer', schema },
        },
        observe ? { privateStructuredDeltas: true } : {},
      ))
        events.push(event);
      return { events, body: jsonBody(sent[0]!) };
    }

    it('delivers split JSON privately but rejects a complete schema violation', async () => {
      const { events } = await run('42}', false, true);
      expect(events).toMatchObject([
        { ok: true, value: { type: 'text_delta', text: '{"answer":' } },
        { ok: true, value: { type: 'text_delta', text: '42}' } },
        { ok: false, error: { code: 'malformed_response' } },
      ]);
    });

    it.each(['answer', 'tool'] as const)(
      'does not accept a %s when the vendor stream is interrupted',
      async kind => {
        const frames =
          kind === 'tool'
            ? truncated
            : textFrames(id, ['{"answer":', '"seems complete"}'], 'pending');
        const { events } = await run('', false, true, frames);
        expect(events).toMatchObject([
          { ok: true, value: { type: 'text_delta' } },
          { ok: true, value: { type: 'text_delta' } },
          { ok: false, error: { code: 'provider_unavailable' } },
        ]);
      },
    );

    it('passes the schema to the wire and emits only the validated terminal object', async () => {
      const { events, body } = await run('"verified"}');
      expect(body).toMatchObject(
        id === 'anthropic-api'
          ? {
              stream: true,
              output_config: { format: { type: 'json_schema', schema } },
            }
          : {
              generationConfig: {
                responseMimeType: 'application/json',
                responseJsonSchema: schema,
              },
            },
      );
      expect(events).toEqual([
        {
          ok: true,
          value: {
            type: 'completed',
            response: expect.objectContaining({
              structuredOutput: { answer: 'verified' },
            }),
          },
        },
      ]);
    });

    it.each([
      ['invalid JSON', '"unfinished', false],
      ['wrong type', '42}', false],
      ['token limit', '"unfinished"}', true],
    ] as const)(
      'rejects %s without releasing raw content',
      async (_, tail, limited) => {
        const { events } = await run(tail, limited);
        expect(events).toEqual([
          {
            ok: false,
            error: expect.objectContaining({ code: 'malformed_response' }),
          },
        ]);
        expect(JSON.stringify(events)).not.toContain('unfinished');
      },
    );
  },
);
