import { isServiceReply, toProviderError } from '../src/errors';

test('preserves only the explicit offline native category', () => {
  expect(toProviderError({ kind: 'offline' })).toMatchObject({
    code: 'provider_unavailable',
    connectivity: 'offline',
  });
  for (const error of [
    { kind: 'transport' },
    { kind: 'transport', code: 'notConnectedToInternet' },
    { httpStatusCode: 503 },
    { kind: 'interrupted' },
    new Error('offline'),
  ]) {
    expect(toProviderError(error).connectivity).toBeUndefined();
  }
});

test('tells an error the service replied with from a request that got no reply', () => {
  for (const error of [
    { httpStatusCode: 503 },
    { kind: 'authentication', httpStatusCode: 401 },
    { kind: 'provider', bodyShape: 'error_event' },
    { userInfo: { kind: 'provider', bodyShape: 'error_object' } },
    { kind: 'incomplete' },
    { kind: 'malformed_response' },
  ])
    expect(isServiceReply(error)).toBe(true);
  for (const error of [
    { kind: 'offline' },
    { kind: 'transport' },
    { kind: 'interrupted' },
    { kind: 'authentication' },
    new Error('cut'),
  ])
    expect(isServiceReply(error)).toBe(false);
});
