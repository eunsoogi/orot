import { bindOwnedLiveFinalizedRequest } from '@orot/agent-runtime';
import { createLiveRecordDecline } from '../liveRecordDecline';
import { canonicalLiveCommonRegistration } from '../ownedLiveConversationDeclarations';
import type { RecordDecline, RegisteredRead } from '../liveRecordConsent';

const first =
  '지금은 그 기록을 찾아볼 수 없어요. 설정의 음성 모델에서 보내는 정보를 확인하면 쓸 수 있어요. 대신 아는 범위에서 답할게요.';
const repeated = '그 기록은 지금 찾아볼 수 없어요.';

function fixture(callId = 'call') {
  const output = jest.fn(() => true);
  let active = true;
  let available = true;
  let inputId = 'input-1';
  const owner = () => ({
    callId,
    sessionId: 'session',
    socketEpoch: 'socket',
    inputId,
    responseId: 'response',
    delegationId: 'delegation',
  });
  const request = () =>
    bindOwnedLiveFinalizedRequest({
      kind: 'confirmed-user-request',
      request: '저장한 기록을 확인해 주세요.',
      owner: owner(),
      activeRequest: () => (active ? owner() : undefined),
      signal: new AbortController().signal,
    })!;
  const protect = jest.fn(async () => available);
  const announce = createLiveRecordDecline({
    callId,
    current: () => active,
    protectedDataAvailable: protect,
    speakLocally: output,
  });
  return {
    announce: (
      item: RegisteredRead,
      status: RecordDecline['status'] = 'revoked',
    ) => announce(item, { read: item, status, current }),
    submit: announce,
    protect,
    request,
    output,
    next: () => {
      inputId = 'input-2';
    },
    lock: () => {
      available = false;
    },
    end: () => {
      active = false;
    },
  };
}

const generation = 'a'.repeat(64);
const credentialEpoch = 'b'.repeat(64);
const backendModel = 'gpt-6-luna';
const grantID = generation + '-model';
const registration = canonicalLiveCommonRegistration({
  generation,
  grantID,
  credentialEpoch,
  backendModel,
  voiceGeneration: 'c'.repeat(64),
  policy: 'common-tools-v4',
});
const current = () => true;
function read(
  request: RegisteredRead['request'],
  tool = 'local-medical-documents',
): RegisteredRead {
  return {
    request,
    registration,
    tool,
    signal: new AbortController().signal,
    current: candidate =>
      candidate.request === request && candidate.tool === tool,
  };
}

test('groups retries and tools by confirmed input and resets on another call', async () => {
  const call = fixture();
  const request = call.request();
  await Promise.all([
    call.announce(read(request)),
    call.announce(read(request, 'local-reviewed-memory')),
  ]);
  await call.announce(read(call.request()));
  expect(call.output.mock.calls).toEqual([[first]]);
  call.next();
  await call.announce(read(call.request()));
  expect(call.output.mock.calls).toEqual([[first], [repeated]]);
  const next = fixture('another-call');
  await next.announce(read(next.request()));
  expect(next.output.mock.calls).toEqual([[first]]);
});

test.each(['missing', 'revoked', 'insufficient'] as const)(
  'accepts a bound %s decision only once even if speech is refused',
  async status => {
    const call = fixture();
    const item = read(call.request());
    call.output.mockReturnValueOnce(false);
    await call.announce(item, status);
    await call.announce(item, status);
    await call.announce(read(call.request(), 'local-reviewed-memory'));
    expect(call.output.mock.calls).toEqual([[first]]);
    call.next();
    await call.announce(read(call.request()), status);
    expect(call.output.mock.calls).toEqual([[first], [first]]);
  },
);

test('an uncertain handoff consumes only that input', async () => {
  const call = fixture();
  call.output.mockImplementationOnce(() => {
    throw new Error('speech unavailable');
  });
  await call.announce(read(call.request()));
  await call.announce(read(call.request()));
  call.next();
  await call.announce(read(call.request()));
  expect(call.output.mock.calls).toEqual([[first], [first]]);
});

test('ignores unbound, unrelated and non-denial outcomes', async () => {
  const call = fixture();
  const item = read(call.request());
  await call.submit(item);
  await call.announce({
    ...item,
    request: { kind: 'context-free' } as never,
  });
  await call.submit(item, {
    read: read(item.request, 'local-reviewed-memory'),
    status: 'missing',
    current,
  });
  for (const status of [
    'unavailable',
    'allowed',
    'mismatch',
    'expired',
    'cancelled',
    'locked',
    'consent_required',
  ]) {
    // Exercise unexpected runtime inputs outside the typed denial contract.
    await call.submit(item, { read: item, status, current } as RecordDecline);
  }
  expect(call.output).not.toHaveBeenCalled();
  await call.announce(item);
  expect(call.output.mock.calls).toEqual([[first]]);
});

test('rechecks the decision, cancellation and protection before speaking', async () => {
  const call = fixture();
  const controller = new AbortController();
  const item = { ...read(call.request()), signal: controller.signal };
  let valid = true;
  call.protect.mockImplementationOnce(async () => {
    valid = false;
    return true;
  });
  await call.submit(item, {
    read: item,
    status: 'revoked',
    current: () => valid,
  });
  call.protect.mockImplementationOnce(async () => {
    controller.abort();
    return true;
  });
  await call.announce(item);
  call.protect.mockResolvedValueOnce(false);
  await call.announce(read(call.request()));
  expect(call.output).not.toHaveBeenCalled();
  await call.announce(read(call.request()));
  expect(call.output.mock.calls).toEqual([[first]]);
});

test('a stale request, another call, a lock or a stopped call cannot speak', async () => {
  const call = fixture();
  const old = read(call.request());
  const pending = call.announce(old);
  call.next();
  await pending;
  await call.announce(old);
  await call.announce(read(fixture('foreign').request()));
  call.lock();
  await call.announce(read(call.request()));
  expect(call.output).not.toHaveBeenCalled();

  const stopped = fixture();
  const ending = stopped.announce(read(stopped.request()));
  stopped.end();
  await ending;
  expect(stopped.output).not.toHaveBeenCalled();
});
