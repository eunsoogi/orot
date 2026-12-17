import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { periodLookupWorkflow } from '../testSupport/periodLookupWorkflow';

// Synthetic transports and consent stores only. No key, account or model is used.
// Wires are request bodies; a string body is counted as sent.
const markers = (wire: unknown) =>
  (typeof wire === 'string' ? wire : JSON.stringify(wire)).split(
    '"cache_control"',
  ).length - 1;
// The first request is the ordered, eligible one. A one-time lookup
// correction keeps its earlier layout and is not marked.
const cachedFirst = (wires: readonly unknown[]) => {
  expect(wires.length).toBeGreaterThan(0);
  expect(markers(wires[0])).toBeGreaterThan(0);
  for (const wire of wires) expect(markers(wire)).toBeLessThanOrEqual(4);
};

test('a new or existing Claude user gets caching on the first eligible request with no extra step', async () => {
  const claude = periodLookupWorkflow('Claude');
  const gemini = periodLookupWorkflow('Gemini');
  // An existing permission record keeps its original shape: no cache flag or migration.
  expect(Object.keys(claude.grant).sort()).toEqual([
    'catalogVersion',
    'identity',
    'permissions',
    'version',
  ]);
  await runMultiAgentWorkflow(claude.run);
  await runMultiAgentWorkflow(gemini.run);
  cachedFirst(claude.wires());
  expect(gemini.wires().length).toBeGreaterThan(0);
  for (const wire of gemini.wires()) expect(markers(wire)).toBe(0);
  // The same permission reads as any other provider: no cache-specific consent.
  expect(claude.readGrant.mock.calls.length).toBe(
    gemini.readGrant.mock.calls.length,
  );
  expect(claude.resolveOwner.mock.calls.length).toBe(
    gemini.resolveOwner.mock.calls.length,
  );
});

test('a revoked permission still blocks the request', async () => {
  const f = periodLookupWorkflow('Claude');
  f.readGrant.mockResolvedValue(null);
  const result = await runMultiAgentWorkflow(f.run);
  expect(result.status).toBe('consent_required');
  expect(f.wires()).toHaveLength(0);
});

test('a switched account or model never inherits the earlier scope, and the new allowed scope is cached', async () => {
  for (const change of ['credentialEpoch', 'modelId'] as const) {
    const f = periodLookupWorkflow('Claude');
    const switched = {
      ...f.owner,
      identity: { ...f.owner.identity, [change]: `switched-${change}` },
    };
    f.resolveOwner.mockResolvedValue(switched);
    const blocked = await runMultiAgentWorkflow(f.run);
    expect(blocked.status).toBe('consent_required');
    expect(f.wires()).toHaveLength(0);
  }
  const f = periodLookupWorkflow('Claude');
  const owner = {
    ...f.owner,
    identity: { ...f.owner.identity, credentialEpoch: 'switched-account' },
  };
  f.resolveOwner.mockResolvedValue(owner);
  f.readGrant.mockResolvedValue({ ...f.grant, identity: owner.identity });
  await runMultiAgentWorkflow(f.run);
  cachedFirst(f.wires());
});
