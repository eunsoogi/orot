import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import {
  liveConfirmedInputs,
  registeredReadBoundary,
} from '../liveRegisteredReadBoundary';

const owner = {
  callId: 'call',
  sessionId: 'session',
  socketEpoch: 'socket',
  delegationId: 'first',
  responseId: 'response',
};
const request = (signal: AbortSignal) => ({ signal }) as EvidenceSearchRequest;

test('only explicit confirmation links retries, including a new delegation, independently of identical words', async () => {
  const controller = new AbortController();
  const inputs = liveConfirmedInputs(owner, () => true);
  const onDenial = jest.fn();
  const handling = { inputs, onDenial };
  const available = jest.fn(async () => true);
  const read = request(controller.signal);
  const missing = {
    status: 'missing',
    request: read,
    current: () => true,
  } as const;
  const unknown = registeredReadBoundary(owner, available, handling);
  const confirm = (_words: string) => inputs.confirm(controller.signal)!;
  const link = confirm('same words');
  link(owner);
  await unknown.check(missing, read);
  expect(unknown.blockedRead()).toBe('missing');
  expect(available).not.toHaveBeenCalled();
  const retry = { ...owner, delegationId: 'retry' };
  expect(inputs.resolve(retry)).toBeUndefined();
  link(retry);
  for (const turn of [owner, { ...owner, responseId: 'next' }, retry]) {
    await registeredReadBoundary(turn, available, handling).check(
      missing,
      read,
    );
  }
  const prior = inputs.resolve(owner)!;
  expect(onDenial.mock.calls).toEqual(Array(3).fill([prior.id, 'missing']));
  for (const field of ['callId', 'sessionId', 'socketEpoch'])
    expect(inputs.resolve({ ...owner, [field]: 'foreign' })).toBeUndefined();
  const next = { ...owner, delegationId: 'new' };
  const nextLink = confirm('same words');
  nextLink(next);
  expect(prior.current()).toBe(false);
  expect(inputs.resolve(next)!.id).not.toBe(prior.id);
  nextLink(owner);
  expect(inputs.resolve(owner)).toBeUndefined();
});

test.each(['cancel', 'stale', 'lock', 'error', 'superseded', 'abort-input'])(
  'recheck immediately before local handling: %s',
  async mode => {
    const confirmation = new AbortController();
    const operation = new AbortController();
    const inputs = liveConfirmedInputs(owner, () => true);
    inputs.confirm(confirmation.signal)!(owner);
    const onDenial = jest.fn();
    let current = true;
    const available = jest.fn(async () => {
      if (mode === 'cancel') operation.abort();
      if (mode === 'stale') current = false;
      if (mode === 'error') throw new Error('unavailable');
      if (mode === 'superseded') inputs.confirm(new AbortController().signal);
      if (mode === 'abort-input') confirmation.abort();
      return mode !== 'lock';
    });
    const turn = registeredReadBoundary(owner, available, { inputs, onDenial });
    const read = request(operation.signal);
    expect(
      await turn.check(
        { status: 'revoked', request: read, current: () => current },
        read,
      ),
    ).toBe(false);
    expect(available).toHaveBeenCalledTimes(1);
    expect(onDenial).not.toHaveBeenCalled();
  },
);
