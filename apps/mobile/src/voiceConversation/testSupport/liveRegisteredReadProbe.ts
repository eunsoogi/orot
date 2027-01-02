import {
  liveConversationToolPolicy,
  registeredLiveConversationTools,
} from '../liveConversationToolPolicy';
import { canonicalLiveCommonRegistration } from '../createLiveCommonHealthPort';
import { isLiveResponsesBackend } from '../../voiceSettings/liveResponsesSettingsIdentity';
import { witness } from './fakeLiveCommonNative';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { fixture } from './liveResponsesProtectedFixture';
import * as review from '../../voiceSettings/liveRegisteredReadConsent';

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
    const [initial] = data.read.mock.calls;
    // Check the callback directly without referencing a dynamic code constructor.
    expect(initial).toHaveLength(4);
    expect(typeof initial![3]).toBe('function');
    expect(initial!.slice(0, 3)).toEqual([
      expect.anything(),
      ['measurements'],
      expected.signal,
    ]);
    expect(permits).toEqual([expected]);
  }

  return {
    reviewed,
    expectAllowedRead,
    restore() {
      data.read.mockImplementation(read);
      reviewed.mockRestore();
    },
  };
}

/** The reads every Live call registers, in declaration order. */
export const catalog = registeredLiveConversationTools.filter(
  id => liveConversationToolPolicy[id].kind === 'read',
);

/** The whole registration of a call without search consent. */
export function registeredCall(v5: boolean) {
  const policy = v5 ? 'common-tools-v5' : witness.policy;
  const base = canonicalLiveCommonRegistration({ ...witness, policy });
  const { backendModel } = base;
  if (!isLiveResponsesBackend(backendModel))
    throw new Error('Unknown test backend');
  return { ...base, backendModel };
}
