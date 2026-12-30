import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { gate } from '../../aiFeatures/integration/testSupport/appleVisitOpeningFixture';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationColdResumeStorage } from '../../storage/conversationColdResumeStorage';
import { createConversationWorkflowContinuationStore } from '../../storage/conversationWorkflowContinuationStore';
import { saveConversationColdBoundary } from '../../storage/saveConversationColdBoundary';
import { runContinuableConversationWorkflow } from '../conversationWorkflowContinuation';
import { runColdConversationWorkflow } from '../runColdConversationWorkflow';
import { discarded } from '../testSupport/streamedEvidenceFixture';
import type { GroundedRagAnswer } from '../task';
import {
  candidate,
  modes,
  validAnswer,
  verifiedColdDecisionHarness,
} from '../testSupport/verifiedColdDecisionHarness';

const identity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};
test.each(
  apiKeyProviders.flatMap(({ id }) => modes.map(mode => ({ id, mode }))),
)(
  '$id resumes only a saved, content-free model decision after reopening SQLite ($mode)',
  async ({ id, mode }) => {
    const directory = mkdtempSync(join(tmpdir(), 'verified-cold-model-'));
    const path = join(directory, 'conversation.sqlite');
    let connection = openSqliteTestDatabase(path);
    const abort = new AbortController();
    const atDecision = gate();
    const finishDecision = gate();
    let running:
      | ReturnType<typeof runContinuableConversationWorkflow<GroundedRagAnswer>>
      | undefined;
    try {
      await prepareBorrowedDatabase(connection.database);
      const requests = createConversationArtifactStorage(connection.database);
      await requests.createSession(
        identity.sessionId,
        await requests.currentGeneration(),
      );
      let pause = () => {};
      const first = verifiedColdDecisionHarness(
        id,
        mode,
        'initial',
        request => {
          if (
            request.toolChoice === 'required' ||
            request.messages.some(
              message =>
                message.role === 'user' &&
                typeof message.content === 'string' &&
                message.content.startsWith(
                  'Return the complete result envelope',
                ),
            )
          )
            pause();
        },
      );
      await requests.startRequest({
        ...identity,
        id: identity.requestId,
        question: first.options.request,
        createdAt: '2026-11-14T00:00:00.000Z',
      });
      const persisted = await createConversationWorkflowContinuationStore(
        connection.database,
        identity,
        saveConversationColdBoundary(
          connection.database,
          identity,
          async () => ({
            evidenceBatches: JSON.parse(
              JSON.stringify([first.options.initialEvidence]),
            ),
          }),
        ),
      );
      running = runContinuableConversationWorkflow(
        first.options,
        {
          signal: abort.signal,
          onModelApprovalWait: () => 'checkpoint-only',
          onTaskStreamEvent: jest.fn(),
        },
        {
          persisted: {
            ...persisted,
            get operationJournal() {
              const journal = persisted.operationJournal!;
              if (mode !== 'before decision') return journal;
              return {
                ...journal,
                // Hold the actual settlement boundary before any durable decision.
                async settle() {
                  atDecision.open();
                  await finishDecision.wait;
                  return 'denied' as const;
                },
              };
            },
          },
          bindPause: requestPause => {
            pause = requestPause;
          },
          waitForContinue: async () => false,
        },
      );
      if (mode === 'before decision') {
        await Promise.race([
          atDecision.wait,
          running.then(() => {
            throw new Error('Missing settlement boundary.');
          }),
        ]);
        const pending = await connection.database.execute(
          "SELECT status, result FROM conversation_operation_journal WHERE status = 'pending'",
        );
        expect(pending.rows).toEqual([{ status: 'pending', result: null }]);
        abort.abort();
        finishDecision.open();
        await running;
      } else {
        expect(await running).toMatchObject({ status: 'paused' });
      }
      expect(first.requests).toHaveLength(1);
      expect(first.cancelled).toHaveLength(mode === 'grounded' ? 1 : 0);
      connection.close();
      connection = openSqliteTestDatabase(path);

      const rows = (
        await connection.database.execute(
          'SELECT input, result FROM conversation_operation_journal',
        )
      ).rows;
      expect(JSON.stringify(rows)).not.toContain(candidate);
      expect(JSON.stringify(rows)).not.toContain(discarded);
      if (mode === 'grounded' || mode === 'reversed')
        expect(JSON.stringify(rows)).toContain(
          mode === 'grounded' ? 'require_evidence' : 'require_full_lookup',
        );
      await createConversationArtifactStorage(
        connection.database,
      ).interruptRecoveredRequests();
      const cold = await createConversationColdResumeStorage(
        connection.database,
      ).open(identity);
      const second = verifiedColdDecisionHarness(id, mode, 'reopened');
      if (mode === 'before decision') {
        expect(cold).toBeUndefined();
        const stopped = await connection.database.execute(
          'SELECT status, interruption_reason FROM conversation_requests WHERE id = ?',
          [identity.requestId],
        );
        expect(stopped.rows).toEqual([
          { status: 'interrupted', interruption_reason: 'process-interrupted' },
        ]);
        expect(second.requests).toHaveLength(0);
        return;
      }
      expect(cold).toBeDefined();
      const result = await runColdConversationWorkflow({
        database: connection.database,
        descriptor: cold!,
        options: second.options,
        invocation: { onTaskStreamEvent: jest.fn() },
        validateSelection: async () => {},
        capture: async () => ({}),
      });
      const ordered = mode === 'grounded' || mode === 'reversed';
      const lookup = ordered || mode === 'required evidence';
      expect(result).toMatchObject({
        status: 'result',
        value: { answer: ordered ? '합성 답변이에요.' : validAnswer },
      });
      expect(second.requests).toHaveLength(lookup ? 2 : 1);
      expect(second.search).toHaveBeenCalledTimes(lookup ? 1 : 0);
      expect(JSON.stringify(second.requests)).not.toContain(candidate);
      expect(JSON.stringify(second.requests)).not.toContain(discarded);
      expect(second.cancelled).toHaveLength(0);
      const after = await connection.database.execute(
        'SELECT input, result FROM conversation_operation_journal',
      );
      expect(JSON.stringify(after.rows)).not.toContain(candidate);
      expect(JSON.stringify(after.rows)).not.toContain(discarded);
    } finally {
      abort.abort();
      finishDecision.open();
      await running?.catch(() => undefined);
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
