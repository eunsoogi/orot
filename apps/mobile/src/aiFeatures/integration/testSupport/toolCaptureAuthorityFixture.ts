import { sharedAncestryProfileFixture } from './sharedAncestryProfileFixture';

export async function toolCaptureAuthorityFixture() {
  const f = await sharedAncestryProfileFixture(1, false);
  const row = (await f.storage.read('turn-0'))!;
  const event = {
    version: 1 as const,
    operationRunId: 'run',
    callId: 'call',
    toolName: 'health',
    order: 1,
    status: 'completed' as const,
    inputSummary: { sourceKind: 'generated_artifact' as const },
    resultSummary: { referenceCount: 1 },
    sources: row.citations!,
  };
  await f.storage.appendToolEvent({
    sessionId: 'session',
    messageId: row.id,
    createdAt: row.createdAt,
    sessionVersion: (await f.storage.activeSessionVersion('session'))!,
    event,
    dependencies: row.sources,
  });
  const turn = (await f.storage.readToolTurns('session'))[0]!;
  let valid = true;
  let transient = false;
  const read = jest.fn(async () =>
    transient
      ? { status: 'unavailable' as const }
      : valid
        ? {
            status: 'available' as const,
            document: { sourceKind: 'personal_record' as const, records: [] },
          }
        : { status: 'changed' as const },
  );
  const validate = jest.fn(async () => valid);
  const registry = f.input.registry;
  const reference = {
    ...row.citations![0]!,
    sourceKind: 'personal_record' as const,
  };
  const alias = registry.add({
    reference,
    content: '',
    readSource: read,
    validate,
  });
  const input = {
    alias,
    sessionId: 'session',
    messageId: row.id,
    runId: event.operationRunId,
    callId: event.callId,
    snapshot: { event: turn.toolEvents[0], lineage: turn.lineages[0] },
    storage: f.storage,
    registry,
  };
  return {
    ...f,
    registry,
    reference,
    input,
    read,
    validate,
    invalidate: () => {
      valid = false;
    },
    unavailable: () => {
      transient = true;
    },
  };
}
