import { geminiGenerateContentWire as wire } from '../geminiGenerateContentWire';
import { syntheticGeminiKey as key } from '../testSupport/syntheticApiHttp';

// Catalog and error classification for the Gemini wire format.
describe('Gemini models and errors', () => {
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
            name: 'models/gemini-a',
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
      models: [{ id: 'gemini-a', displayName: 'Gemini A' }],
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
