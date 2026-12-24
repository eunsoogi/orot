import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { captureConversationToolSources } from '../../aiFeatures/integration/captureConversationToolSources';
import {
  identity,
  memoryEvidence,
  startRequest,
} from '../testSupport/answerFromMemory';
import { conversationActionRecoveryFixture } from '../testSupport/conversationActionRecoveryFixture';
import { secret, states, type State } from '../testSupport/deletedMemoryText';
import {
  textLeftByDeletionAt,
  type Flow,
} from '../testSupport/lateMemoryWrites';
import { reconstruction } from '../testSupport/recoveryOfMemory';

const createdAt = '2026-11-14T00:00:00.000Z';

/** The request with a tool step that found the memory, as the app captures it. */
async function readByTool(database: Parameters<Flow>[0]) {
  const storage = await startRequest(database, 'Synthetic question');
  const registry = new LocalEvidenceReferenceRegistry();
  const { items } = await memoryEvidence(database, registry);
  const { sourceKind, sourceId, sourceRevision, evidenceId, evidenceRevision } =
    items[0]!;
  const step = await captureConversationToolSources(
    {
      version: 1,
      operationRunId: 'run',
      callId: 'call',
      toolName: 'memory',
      order: 1,
      status: 'completed',
      inputSummary: { sourceKind: 'reviewed_memory' },
      resultSummary: { referenceCount: 1 },
      sources: [
        {
          sourceKind,
          sourceId,
          sourceRevision,
          evidenceId,
          evidenceRevision,
        },
      ],
    },
    registry,
  );
  return { storage, step };
}

/** Each write as late as it can be: nothing checks the memory after it was
 * read, except the writer itself. */
const writes: Record<string, Flow> = {
  'a preview': async database => {
    const { storage, step } = await readByTool(database);
    const boundary = await storage.invalidatePreview(identity);
    await storage.preparePreview(identity, boundary, {
      providerId: 'provider',
      modelId: 'model',
      sources: step.dependencies as never,
    });
    const written = await storage.writePreview(
      identity,
      boundary,
      `${secret} partial answer`,
    );
    return written ? 'written' : 'refused';
  },
  'a tool step': async database => {
    const { storage, step } = await readByTool(database);
    const turn = {
      sessionId: 'session',
      sessionVersion: 0,
      messageId: 'request',
      createdAt,
    };
    await storage.appendToolEvent({
      ...turn,
      event: { ...step.event, status: 'started', sources: [] },
    });
    await storage.appendToolEvent({ ...turn, ...step });
    return 'written';
  },
  'the recovery of a save': async database => {
    const f = await conversationActionRecoveryFixture(undefined, {
      connection: { database } as never,
      evidence: async () => {
        await memoryEvidence(database, new LocalEvidenceReferenceRegistry());
        const text = `${secret} evidence`;
        return {
          text,
          reconstruction: {
            reconstruction: reconstruction('memory', text, true),
          } as never,
        };
      },
    });
    await f.db.execute(
      "UPDATE conversation_action_recovery SET status = 'committed', entry_id = 'entry'",
    );
    return 'written';
  },
};

// The fixture of a save puts the model input in place itself. The writer of the
// app is in `lateInstructionWrite`.
const byTheApp = (written: readonly string[]) =>
  written.filter(place => !place.includes('conversation_operation_journal'));

describe.each(Object.keys(writes))(
  'no deletion around the write of %s leaves the text',
  name => {
    test.each(Object.keys(states) as State[])(
      '%s',
      async state => {
        const swept = await textLeftByDeletionAt(
          state,
          (database, type) => writes[name]!(database, type).catch(String),
          // A preview that is already saved stays, as every saved result does.
          { afterwards: false },
        );
        expect(swept).toMatchObject({ outcome: 'written', left: [] });
        expect(byTheApp(swept.written)).toEqual([]);
        expect(swept.deletions).toBeGreaterThan(10);
      },
      120_000,
    );
  },
);

test.each(Object.keys(writes))(
  'the person can still erase all text when the source went around the write of %s',
  async name => {
    const swept = await textLeftByDeletionAt(
      'built on an existing record',
      (database, type) => writes[name]!(database, type).catch(String),
      { afterwards: false, sourceOnly: true },
    );
    expect(swept).toMatchObject({ outcome: 'written', left: [] });
    expect(byTheApp(swept.written)).toEqual([]);
    expect(swept.deletions).toBeGreaterThan(10);
  },
  120_000,
);
