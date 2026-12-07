import {
  ApiConnectionError,
  fetchApiHttpTransport,
  wasRedirected,
} from '../apiKeyHttp';

// React Native's XHR-based fetch may follow a redirect despite `redirect: 'error'`, so
// the transport also refuses a response that reports one.
const request = {
  url: 'https://api.anthropic.com/v1/models?limit=100',
  method: 'GET' as const,
  headers: { 'content-type': 'application/json' },
};
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const respond = (fields: Record<string, unknown>) => {
  globalThis.fetch = jest.fn(async () => ({
    status: 200,
    json: async () => ({ data: [] }),
    ...fields,
  })) as unknown as typeof fetch;
};

it.each([
  { redirected: true, url: request.url },
  { redirected: false, url: 'https://elsewhere.example/v1/models' },
])('refuses a redirected response %#', async fields => {
  respond(fields);
  await expect(fetchApiHttpTransport(request)).rejects.toEqual(
    new ApiConnectionError('network'),
  );
});

it('accepts a direct response from the requested origin', async () => {
  respond({ redirected: false, url: request.url });
  await expect(fetchApiHttpTransport(request)).resolves.toEqual({
    status: 200,
    json: { data: [] },
  });
  expect(jest.mocked(globalThis.fetch).mock.calls[0]![1]).toMatchObject({
    redirect: 'error',
  });
});

it('compares origins only, so a platform that omits the final URL still works', () => {
  expect(wasRedirected(request.url, {})).toBe(false);
  expect(
    wasRedirected(request.url, { url: 'HTTPS://API.ANTHROPIC.COM/v1/models' }),
  ).toBe(false);
  expect(
    wasRedirected(request.url, { url: 'http://api.anthropic.com/v1/models' }),
  ).toBe(true);
});
