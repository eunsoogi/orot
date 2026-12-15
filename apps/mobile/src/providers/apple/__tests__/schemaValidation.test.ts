import { healthNumericToolSchema } from '../../../healthEvidence/healthContext/numericRequest';
import { serializeAppleRequest } from '../serializeRequest';
import { visitInstantPattern } from '../schema-helpers';

describe('Apple native request validation', () => {
  it('rejects unsupported schema keywords and non-text inputs before native inference', () => {
    expect(() =>
      serializeAppleRequest({
        messages: [{ role: 'user', content: 'Generate.' }],
        responseFormat: {
          name: 'unsafe',
          schema: { type: 'string', pattern: '.*' },
        },
      }),
    ).toThrow('unsupported JSON Schema keyword');

    expect(() =>
      serializeAppleRequest({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', data: new Uint8Array(), mediaType: 'image/png' },
            ],
          },
        ],
      }),
    ).toThrow('text input only');
  });

  it.each([
    ['local-health-context', '.*'],
    ['unrelated-tool', visitInstantPattern],
    ['local-health-context', visitInstantPattern],
  ])(
    'rejects patterns outside the closed Visit fields (%s)',
    (name, pattern) => {
      const run = () =>
        serializeAppleRequest({
          messages: [{ role: 'user', content: 'Synthetic.' }],
          tools: [
            {
              name,
              inputSchema: {
                type: 'object',
                properties: { unrelated: { type: 'string', pattern } },
              },
            },
          ],
          toolChoice: 'required',
        });
      expect(run).toThrow('unsupported JSON Schema keyword');
      try {
        run();
      } catch (error) {
        expect(error).toMatchObject({ code: 'UNSUPPORTED_CAPABILITY' });
      }
    },
  );

  it('guides only the exact tagged Visit date leaves, not arbitrary regex or adjacent fields', () => {
    const field = (pattern?: string) => ({
      type: 'string',
      ...(pattern ? { pattern } : {}),
    });
    const run = (
      start: string,
      zone?: string,
      numeric?: ReturnType<typeof healthNumericToolSchema>,
    ) =>
      serializeAppleRequest({
        messages: [{ role: 'user', content: 'Synthetic.' }],
        tools: [
          {
            name: 'local-health-context',
            inputSchema: {
              type: 'object',
              properties: {
                topics: { type: 'array', items: field() },
                detail: field(),
                ...(numeric && { numeric }),
                period: {
                  anyOf: [
                    {
                      type: 'object',
                      properties: {
                        mode: { enum: ['relative'] },
                        days: { type: 'integer' },
                      },
                    },
                    {
                      type: 'object',
                      properties: {
                        mode: { enum: ['explicit'] },
                        window: {
                          type: 'object',
                          properties: {
                            fromInclusive: field(start),
                            toExclusive: field(visitInstantPattern),
                            timeZone: field(zone),
                          },
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
        toolChoice: 'required',
      });
    expect(JSON.stringify(run(visitInstantPattern).nativeTools)).toContain(
      'visitIsoInstant',
    );
    expect(
      JSON.stringify(
        run(visitInstantPattern, undefined, healthNumericToolSchema())
          .nativeTools,
      ),
    ).toContain('visitIsoInstant');
    expect(() =>
      run(visitInstantPattern, undefined, {
        ...healthNumericToolSchema(),
        description: 'fake',
      }),
    ).toThrow('unsupported JSON Schema keyword');
    expect(() => run('.*')).toThrow('unsupported JSON Schema keyword');
    expect(() => run(visitInstantPattern, visitInstantPattern)).toThrow(
      'unsupported JSON Schema keyword',
    );
  });

  it('rejects schema combinations and constraints the native guided schema cannot preserve', () => {
    expect(() =>
      serializeAppleRequest({
        messages: [{ role: 'user', content: 'Generate.' }],
        responseFormat: {
          name: 'ambiguous',
          schema: {
            type: 'object',
            properties: {},
            anyOf: [{ type: 'string' }],
          },
        },
      }),
    ).toThrow('cannot be represented');

    expect(() =>
      serializeAppleRequest({
        messages: [{ role: 'user', content: 'Generate.' }],
        responseFormat: {
          name: 'invalid',
          schema: { type: 'object', properties: {}, required: ['missing'] },
        },
      }),
    ).toThrow('Required schema property is missing');

    expect(() =>
      serializeAppleRequest({
        messages: [{ role: 'user', content: 'Generate.' }],
        responseFormat: {
          name: 'range',
          schema: {
            type: 'array',
            items: { type: 'string' },
            minItems: 3,
            maxItems: 1,
          },
        },
      }),
    ).toThrow('invalid item range');
  });
});
