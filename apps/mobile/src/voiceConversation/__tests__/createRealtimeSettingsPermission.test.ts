import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { createRealtimeSettingsPermission } from '../createRealtimeSettingsPermission';

const consent: ExecutionConsentPort = {
  authorize: jest.fn(async () => 'authorized' as const),
  isAuthorizationCurrent: jest.fn(() => true),
  subscribeAuthorizationInvalidation: jest.fn(() => () => {}),
};
// The same call as the Live conversation entry makes.
const livePermission = () => createRealtimeSettingsPermission(consent, true);

beforeEach(() => {
  jest.mocked(consent.authorize).mockReset().mockResolvedValue('authorized');
  jest
    .mocked(consent.isAuthorizationCurrent!)
    .mockReset()
    .mockReturnValue(true);
  jest
    .mocked(consent.subscribeAuthorizationInvalidation!)
    .mockReset()
    .mockReturnValue(() => {});
});

it('keeps the exact audio request current and aborts its call on revocation', async () => {
  let invalidate = () => {};
  const removed = jest.fn();
  jest
    .mocked(consent.subscribeAuthorizationInvalidation!)
    .mockImplementation((_request, listener) => {
      invalidate = listener;
      return removed;
    });
  const permission = livePermission();
  const stopped = jest.fn();
  expect(await permission.authorize(liveVoiceModelId, stopped)).toBe(true);
  const request = jest.mocked(consent.authorize).mock.calls[0][0];
  expect(request).toMatchObject({
    providerId: 'openai-live',
    modelId: 'gpt-live-1.1',
    recipient: 'OpenAI Live API',
    consentScope: { purpose: 'live_audio' },
  });
  expect(consent.subscribeAuthorizationInvalidation).toHaveBeenCalledWith(
    request,
    expect.any(Function),
  );
  invalidate();
  expect(request.signal.aborted).toBe(true);
  expect(stopped).toHaveBeenCalledTimes(1);
  expect(removed).toHaveBeenCalledTimes(1);
  expect(permission.current()).toBe(false);
});

it('cannot resurrect a stopped pending approval and treats storage failure as denied', async () => {
  let complete!: (value: 'authorized') => void;
  let request!: OutboundProcessingRequest;
  jest.mocked(consent.authorize).mockImplementationOnce(value => {
    request = value;
    return new Promise(resolve => {
      complete = resolve;
    });
  });
  const permission = livePermission();
  const pending = permission.authorize(liveVoiceModelId, jest.fn());
  permission.stop();
  complete('authorized');
  expect(await pending).toBe(false);
  expect(request.signal.aborted).toBe(true);
  jest
    .mocked(consent.authorize)
    .mockRejectedValueOnce(new Error('Synthetic Keychain error'));
  expect(await permission.authorize(liveVoiceModelId, jest.fn())).toBe(false);
  expect(permission.current()).toBe(false);
});

it('cleans synchronous invalidation during subscription and denies without a live fence', async () => {
  const removed = jest.fn();
  jest
    .mocked(consent.subscribeAuthorizationInvalidation!)
    .mockImplementation((_request, listener) => {
      listener();
      return removed;
    });
  const permission = livePermission();
  expect(await permission.authorize(liveVoiceModelId, jest.fn())).toBe(false);
  expect(removed).toHaveBeenCalledTimes(1);
  jest
    .mocked(consent.subscribeAuthorizationInvalidation!)
    .mockReturnValue(() => {});
  jest.mocked(consent.isAuthorizationCurrent!).mockReturnValue(false);
  expect(await permission.authorize(liveVoiceModelId, jest.fn())).toBe(false);
  expect(permission.current()).toBe(false);
});

it('names a missing consent only when the consent itself is gone', async () => {
  const permission = livePermission();
  expect(permission.denied()).toBe(false);
  await permission.authorize(liveVoiceModelId, jest.fn());
  // Leaving the app and ending the call leave the consent as it is.
  permission.park();
  expect([permission.current(), permission.denied()]).toEqual([false, false]);
  permission.stop();
  expect(permission.denied()).toBe(false);

  let answer!: (value: 'authorized') => void;
  jest
    .mocked(consent.authorize)
    .mockImplementationOnce(() => new Promise(done => (answer = done)));
  const cancelled = permission.authorize(liveVoiceModelId, jest.fn());
  permission.park();
  answer('authorized');
  expect([await cancelled, permission.denied()]).toEqual([false, false]);

  await permission.authorize(liveVoiceModelId, jest.fn());
  jest.mocked(consent.isAuthorizationCurrent!).mockReturnValue(false);
  expect(permission.denied()).toBe(true);
  permission.stop();
  jest.mocked(consent.authorize).mockResolvedValueOnce('renewal_required');
  expect(await permission.authorize(liveVoiceModelId, jest.fn())).toBe(false);
  expect(permission.denied()).toBe(true);
});
