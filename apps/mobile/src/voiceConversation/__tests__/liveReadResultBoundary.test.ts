import type { EvidenceBatch } from '@orot/agent-runtime';
import { canonicalLiveReadPayload } from '../canonicalLiveReadPayload';
import { liveCommonCatalog } from '../liveConversationReadCatalog';

const tool = 'local-personal-records';
const item = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-private-original',
  sourceRevision: 'synthetic-original-revision',
  evidenceId: 'e1',
  evidenceRevision: 'revision',
  content: 'Synthetic evidence',
  locator: null,
  effectiveTime: null,
  reviewState: 'unreviewed',
} satisfies EvidenceBatch['items'][number];

test('the recorded Live read payload projects only its three public item keys', () => {
  const projected = canonicalLiveReadPayload(tool, {
    items: [item],
    coverage: [],
    conflicts: [],
  })!;
  expect(projected.payload).toEqual({
    tool,
    items: [
      {
        evidenceId: 'e1',
        evidenceRevision: 'revision',
        content: 'Synthetic evidence',
      },
    ],
    complete: true,
  });
  expect(
    liveCommonCatalog('common-tools-v4').acceptsResult(
      tool,
      projected.serialized,
    ),
  ).toBe(true);
  expect(
    liveCommonCatalog('common-tools-v4').acceptsResult(
      tool,
      JSON.stringify({
        ...projected.payload,
        items: [
          { ...projected.payload.items[0], privateSource: item.sourceId },
        ],
      }),
    ),
  ).toBe(false);
});

test('a projected result marks omitted rows partial for both item and byte limits', () => {
  const base = { coverage: [], conflicts: [] };
  const nine = Array.from({ length: 9 }, (_, i) => ({
    ...item,
    evidenceId: `e${i + 1}`,
  }));
  const overCount = canonicalLiveReadPayload(tool, { ...base, items: nine })!;
  expect(overCount.payload.complete).toBe(false);
  expect(overCount.payload.items.map(r => r.evidenceId)).toEqual(
    nine.slice(0, 8).map(r => r.evidenceId),
  );

  const overBytes = canonicalLiveReadPayload(tool, {
    ...base,
    items: [item, { ...item, evidenceId: 'e2', content: '가'.repeat(11000) }],
  })!;
  expect(overBytes.payload.complete).toBe(false);
  expect(overBytes.payload.items.map(r => r.evidenceId)).toEqual(['e1']);
  expect(
    liveCommonCatalog('common-tools-v4').acceptsResult(
      tool,
      overBytes.serialized,
    ),
  ).toBe(true);
});

test('a first item over the limit still sends that the answer is partial', () => {
  const projected = canonicalLiveReadPayload(tool, {
    items: [{ ...item, content: '가'.repeat(11000) }],
    coverage: [],
    conflicts: [],
  })!;
  expect(projected.payload).toEqual({ tool, items: [], complete: false });
  expect(
    liveCommonCatalog('common-tools-v4').acceptsResult(
      tool,
      projected.serialized,
    ),
  ).toBe(true);
});
