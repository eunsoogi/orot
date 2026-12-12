import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { fixture } from './liveResponsesProtectedFixture';
import * as review from '../../voiceSettings/liveRegisteredReadConsent';
import * as freshness from '../../aiFeatures/integration/refreshHealthContextRead';

export function observeRegisteredReads(
  data: Awaited<ReturnType<typeof fixture>>,
) {
  const original = review.reviewLiveRegisteredRead;
  let decision: Awaited<ReturnType<typeof original>> | undefined;
  const reviewed = jest
    .spyOn(review, 'reviewLiveRegisteredRead')
    .mockImplementation(async (...args) => {
      decision = await original(...args);
      return decision;
    });
  const refresh = jest.spyOn(freshness, 'refreshHealthContextRead');
  const read = data.read.getMockImplementation()!;
  const permits: (EvidenceSearchRequest | undefined)[] = [];
  data.read.mockImplementation((...args) => {
    // Snapshot the live decision at each read, before touching SQLite.
    permits.push(
      decision?.status === 'allowed' && decision.current()
        ? decision.request
        : undefined,
    );
    return read(...args);
  });
  function expectAllowedRead(expected: EvidenceSearchRequest) {
    expect(reviewed).toHaveBeenCalledTimes(1);
    expect(reviewed.mock.calls[0]![1].request).toBe(expected);
    expect(decision?.status).toBe('allowed');
    expect(refresh).toHaveBeenCalledTimes(1);
    const [first, second] = data.read.mock.invocationCallOrder;
    const [check] = refresh.mock.invocationCallOrder;
    expect(first).toBeLessThan(check!);
    expect(second).toBeGreaterThan(check!);
    const [initial, recheck] = data.read.mock.calls;
    expect(initial).toEqual([
      expect.anything(),
      ['measurements'],
      expected.signal,
      expect.any(Function),
    ]);
    expect(refresh.mock.calls[0]![0].scope.window).toBe(initial![0]);
    expect(refresh.mock.calls[0]![0].scope.topic).toBe('measurements');
    expect(recheck).toEqual([initial![0], ['measurements'], expected.signal]);
    expect(permits).toHaveLength(2);
    expect(permits[0]).toBe(expected);
    expect(permits[1]).toBe(expected);
  }

  return {
    reviewed,
    refresh,
    expectAllowedRead,
    restore() {
      data.read.mockImplementation(read);
      refresh.mockRestore();
      reviewed.mockRestore();
    },
  };
}
