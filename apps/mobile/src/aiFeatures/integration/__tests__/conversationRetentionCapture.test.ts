import { createConversationRetentionBridge } from '../conversationRetentionBridge';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { RetainedMaterial } from '../retainedMaterial';

const answer = {
  status: 'answer',
  answer: 'Synthetic',
  citations: [],
} as const;

/** One answer over a record that no longer opens when the answer is saved. */
function fixture(retained?: RetainedMaterial) {
  const registry = new LocalEvidenceReferenceRegistry();
  const readSource = jest.fn(async () => ({ status: 'missing' as const }));
  const item = registry.add({
    reference: {
      sourceKind: 'personal_record',
      sourceId: 'source',
      sourceRevision: 'one',
      evidenceId: 'record',
      evidenceRevision: 'one',
      locator: { kind: 'structured_record', recordId: 'record' },
      effectiveTime: null,
      reviewState: 'reviewed',
    },
    content: 'Synthetic',
    validate: async () => false,
    readSource,
    ...(retained ? { retained } : {}),
  });
  const save = jest.fn(async () => {});
  const failed = jest.fn();
  const controller = new AbortController();
  const bridge = createConversationRetentionBridge({
    observer: { onRetentionCandidate: save, onRetentionFailure: failed },
    registry,
    question: 'Synthetic question',
    providerId: 'provider',
    modelId: 'model',
    signal: controller.signal,
  });
  bridge.onValidatedEvidence([item]);
  return { bridge, controller, failed, item, readSource, save };
}

const records = [
  { kind: 'health_observation' as const, id: 'record', revision: 'one' },
];

test('an answer is saved with the records it was built from, without a new read', async () => {
  const f = fixture({ records });
  const finished = await f.bridge.finish({ ...answer, citations: [f.item] });
  expect(finished.outcome.status).toBe('answer');
  expect(f.save).toHaveBeenCalledTimes(1);
  expect(f.save).toHaveBeenCalledWith(
    expect.objectContaining({
      sources: [expect.objectContaining({ records })],
    }),
    expect.any(AbortSignal),
  );
  expect(f.readSource).not.toHaveBeenCalled();
  expect(f.failed).not.toHaveBeenCalled();
});

test('an answer without a known origin stays shown and offers the unsaved recovery', async () => {
  const f = fixture();
  const finished = await f.bridge.finish({ ...answer, citations: [f.item] });
  expect(finished.outcome.status).toBe('answer');
  expect(f.save).not.toHaveBeenCalled();
  expect(f.failed).toHaveBeenCalledTimes(1);
});

test('a stopped request is not saved', async () => {
  const f = fixture({ records });
  f.controller.abort();
  await f.bridge.finish({ ...answer, citations: [f.item] });
  expect(f.save).not.toHaveBeenCalled();
});
