import { geminiGenerateContentWire as wire } from '../geminiGenerateContentWire';
import { syntheticGeminiKey as key } from '../testSupport/syntheticApiHttp';

// Catalog and error classification for the Gemini wire format.
describe('Gemini models and errors', () => {
  it('does not infer image support from family names or a model without generateContent', () => {
    const models = [
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.1-flash-lite',
      'gemini-4-carbon-unknown',
      'gemini-4-argon',
      'gemini-3.8-flash-tts',
      'gemini-3.5-transcribe',
      'gemini-3.1-flash-image',
      'gemini-embedding-2',
      'gemini-decision-2',
    ].map(id => ({
      name: 'models/' + id,
      supportedGenerationMethods: ['generateContent'],
    }));
    const page = wire.parseModels({
      models: [
        ...models,
        {
          name: 'models/gemini-4-carbon',
          supportedGenerationMethods: ['countTokens'],
        },
      ],
    });
    expect(page?.models.map(model => !!model.directPhoto)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it('lists only generateContent models with documented pagination', () => {
    expect(wire.modelsRequest(key).url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
    );
    expect(wire.modelsRequest(key, 'next page').url).toContain(
      'pageToken=next%20page',
    );
    expect(
      wire.parseModels({
        models: [
          {
            name: 'models/gemini-4-carbon',
            displayName: 'Gemini A',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
          {
            name: 'models/embedding-a',
            displayName: 'Embedding',
            supportedGenerationMethods: ['embedContent'],
          },
          {
            name: 'tunedModels/x',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
        nextPageToken: 'token-2',
      }),
    ).toEqual({
      models: [
        {
          id: 'gemini-4-carbon',
          displayName: 'Gemini A',
          directPhoto: true,
          structuredPhoto: true,
        },
      ],
      nextPageToken: 'token-2',
    });
    expect(wire.parseModels({})).toEqual({ models: [] });
    expect(wire.parseModels({ models: 'bad' })).toBeNull();
  });

  it.each([
    [
      400,
      {
        error: {
          status: 'INVALID_ARGUMENT',
          details: [{ reason: 'API_KEY_INVALID' }],
        },
      },
      'invalid-key',
    ],
    [401, { error: { status: 'UNAUTHENTICATED' } }, 'invalid-key'],
    [403, { error: { status: 'PERMISSION_DENIED' } }, 'permission'],
    [429, { error: { status: 'RESOURCE_EXHAUSTED' } }, 'rate-limited'],
    [429, { error: { code: 'quota_exceeded' } }, 'quota'],
    [503, { error: { status: 'UNAVAILABLE' } }, 'unavailable'],
    [400, { error: { status: 'INVALID_ARGUMENT' } }, 'invalid-request'],
    [500, undefined, 'unavailable'],
  ])('classifies HTTP %i as the shared state', (status, body, kind) => {
    expect(wire.classifyFailure(status, body)).toBe(kind);
  });
});
