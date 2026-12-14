import { anthropicMessagesWire as wire } from '../anthropicMessagesWire';
import { syntheticAnthropicKey as key } from '../testSupport/syntheticApiHttp';

// Catalog and error classification for the Anthropic wire format.
describe('Anthropic models and errors', () => {
  it('lists models with documented pagination and safe identifiers', () => {
    expect(wire.modelsRequest(key).url).toBe(
      'https://api.anthropic.com/v1/models?limit=100',
    );
    expect(wire.modelsRequest(key, 'model-b').url).toBe(
      'https://api.anthropic.com/v1/models?limit=100&after_id=model-b',
    );
    expect(
      wire.parseModels({
        data: [
          { id: 'claude-a', display_name: 'Claude A' },
          { id: '../bad', display_name: 'Bad' },
          { id: 'claude-b' },
        ],
        has_more: true,
        last_id: 'claude-b',
      }),
    ).toEqual({
      models: [
        { id: 'claude-a', displayName: 'Claude A' },
        { id: 'claude-b', displayName: 'claude-b' },
      ],
      nextPageToken: 'claude-b',
    });
    expect(wire.parseModels({ object: 'list' })).toBeNull();
  });

  it.each([
    [401, 'authentication_error', 'invalid-key'],
    [403, 'permission_error', 'permission'],
    [402, 'billing_error', 'quota'],
    [429, 'rate_limit_error', 'rate-limited'],
    [529, 'overloaded_error', 'unavailable'],
    [500, 'api_error', 'unavailable'],
    [400, 'invalid_request_error', 'invalid-request'],
    [404, 'not_found_error', 'invalid-request'],
  ])('classifies HTTP %i %s as %s', (status, type, kind) => {
    expect(
      wire.classifyFailure(status, {
        type: 'error',
        error: { type, message: 'synthetic' },
      }),
    ).toBe(kind);
  });
});

it('requires the documented Anthropic error shape before suggesting a workspace key', () => {
  const message =
    'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header.';
  const response = {
    type: 'error',
    error: { type: 'invalid_request_error', message },
  };
  expect(wire.classifyFailure(400, response)).toBe('workspace-required');
  expect(wire.classifyFailure(404, response)).toBe('invalid-request');
  expect(
    wire.classifyFailure(403, { error: { type: 'permission_error', message } }),
  ).toBe('permission');
  expect(
    wire.classifyFailure(400, {
      error: {
        type: 'invalid_request_error',
        message: 'anthropic-workspace-id header must be a valid workspace ID.',
      },
    }),
  ).toBe('invalid-request');
});
