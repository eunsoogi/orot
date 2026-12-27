import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { registeredReadBoundary } from '../liveRegisteredReadBoundary';

const request = () =>
  ({ signal: new AbortController().signal }) as EvidenceSearchRequest;

test.each(['missing', 'revoked', 'insufficient'] as const)(
  'a %s decision blocks the read and keeps its reason on that turn only',
  status => {
    const read = request();
    const turn = registeredReadBoundary();
    expect(turn.blockedRead()).toBeUndefined();
    expect(
      turn.check({ status, request: read, current: () => true }, read),
    ).toBe(false);
    expect(turn.blockedRead()).toBe(status);
    expect(registeredReadBoundary().blockedRead()).toBeUndefined();
  },
);

test.each([
  { status: 'mismatch' },
  { status: 'unavailable' },
  { status: 'expired' },
  { status: 'cancelled' },
  { status: 'locked' },
] as const)(
  'a $status decision without a bound request blocks the read',
  decision => {
    const turn = registeredReadBoundary();
    expect(turn.check(decision, request())).toBe(false);
    expect(turn.blockedRead()).toBe(decision.status);
  },
);

test('an allowed decision admits only the exact reviewed request', () => {
  const read = request();
  const current = jest.fn(() => true);
  const allowed = { status: 'allowed', request: read, current } as const;
  const turn = registeredReadBoundary();
  expect(turn.check(allowed, read)).toEqual({ current });
  expect(turn.blockedRead()).toBeUndefined();
  expect(turn.check(allowed, request())).toBe(false);
  expect(turn.blockedRead()).toBe('mismatch');
});
