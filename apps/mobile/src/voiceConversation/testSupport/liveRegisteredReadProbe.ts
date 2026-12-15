import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
} from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { canonicalLiveCommonRegistration } from '../createLiveCommonHealthPort';
import { isLiveResponsesBackend } from '../../voiceSettings/liveResponsesSettingsIdentity';
import { witness } from './fakeLiveCommonNative';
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
    // Check the callback directly without referencing a dynamic code constructor.
    expect(initial).toHaveLength(4);
    expect(typeof initial![3]).toBe('function');
    expect(initial!.slice(0, 3)).toEqual([
      expect.anything(),
      ['measurements'],
      expected.signal,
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

export const catalog = ['local-health-context', 'local-personal-records'];

/** A two-tool registration built from the canonical text declarations. */
export function twoToolRegistration(v5: boolean) {
  const policy = v5 ? 'common-tools-v5' : witness.policy;
  const { data } = localData([]);
  const registry = new LocalEvidenceReferenceRegistry();
  const { tools } = createConversationToolBundle({
    data: { ...data, readHealthContext: jest.fn() },
    registry,
    researchInputs: createResearchInputTracker(registry),
    publicSearchSucceeded: false,
  });
  const declarations = createLiveToolManifest(
    catalog.map(id =>
      conversationNativeToolDefinition(tools.find(tool => tool.id === id)!),
    ),
  )!.declarations;
  const base = canonicalLiveCommonRegistration({ ...witness, policy });
  const { backendModel } = base;
  if (!isLiveResponsesBackend(backendModel))
    throw new Error('Unknown test backend');
  return { ...base, backendModel, tools: declarations };
}
