import { sourcesOpen } from '../testSupport/sourcesOpen';
import { protectedData } from '../../../../test-support/mocks/unlockedDevice';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createColdConversationSourceResolvers } from '../coldConversationSourceResolvers';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

const owner = {
  sessionId: 'session',
  sessionVersion: 0,
  requestId: 'request',
  operationRunId: 'run',
};
const signal = () => new AbortController().signal;
const opened = {
  status: 'available' as const,
  document: { sourceKind: 'personal_record' as const, records: [] },
};

/** A source of a turn that the app resumed: its registry was restored from the
 * snapshot, and only the read by identity can still open it. */
function resumedSource(sourceKind: EvidenceReference['sourceKind']) {
  const readers = {
    validate: jest.fn(async () => false),
    readSource: jest.fn(async () => ({ status: 'changed' as const })),
    openSaved: jest.fn(async () => opened),
  };
  const add = (registry: LocalEvidenceReferenceRegistry) =>
    registry.addReference({
      reference: {
        sourceKind,
        sourceId: 'synthetic',
        sourceRevision: 'v1',
        evidenceId: 'synthetic',
        evidenceRevision: 'v1',
        locator: { kind: 'synthetic' },
        effectiveTime: null,
        reviewState: 'unknown',
      },
      ...readers,
    });
  const live = new LocalEvidenceReferenceRegistry();
  const alias = add(live);
  const fresh = new LocalEvidenceReferenceRegistry();
  add(fresh);
  const registry = LocalEvidenceReferenceRegistry.restore(
    live.snapshot(),
    fresh,
  );
  const isCurrent = jest.fn(async () => true);
  const routing = createColdConversationSourceResolvers();
  routing.register({ owner, registry, isCurrent });
  return {
    ...readers,
    alias,
    registry,
    isCurrent,
    press: () => routing.readSource(owner, alias, signal()),
  };
}

test('a source of a resumed turn keeps its read by identity, and reads nothing while locked', async () => {
  const f = resumedSource('personal_record');
  expect(await f.press()).toEqual(opened);
  jest.clearAllMocks();
  protectedData.available = false;
  expect(await f.press()).toEqual({ status: 'unavailable' });
  // Not even the stored owner of the turn is looked up.
  expect(f.isCurrent).not.toHaveBeenCalled();
  expect(f.openSaved).not.toHaveBeenCalled();
  protectedData.available = true;
  expect(await f.press()).toEqual(opened);
  expect(f.readSource).not.toHaveBeenCalled();
  // A model still needs the strict check.
  expect(await sourcesOpen(f.registry, [f.alias], signal())).toBe(false);
});

test('medical literature of a resumed turn opens while locked', async () => {
  const f = resumedSource('external_medical');
  protectedData.available = false;
  expect(await f.press()).toEqual(opened);
});
