import { openMigratedConnection } from '../../../test-support/withMigratedDatabase';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationWorkflowContinuationStore } from '../../storage/conversationWorkflowContinuationStore';
const { partitionFixture } = jest.requireActual<{
  partitionFixture(): {
    options: MultiAgentWorkflowOptions;
    requests: LanguageModelRequest[];
  };
}>(
  '../../../../../packages/agent-runtime/__tests__/partitioned-result-fixtures',
);

/** Real SQLite journal and LangGraph checkpoints; only provider responses and approval taps are synthetic. */
export async function secondPartitionApprovalFixture() {
  const connection = await openMigratedConnection(
    openSqliteTestDatabase(':memory:'),
  );

  const requests = createConversationArtifactStorage(connection.database);
  await requests.createSession('session', await requests.currentGeneration());
  const f = partitionFixture();
  await connection.database.execute(
    "INSERT INTO source_records (id, ingested_at, payload_json) VALUES ('source-0', '2026-11-14T00:00:00Z', '{}')",
  );
  let requestPause = () => {};
  let approvals = 0;
  const consent = {
    authorize: jest.fn(async () => {
      approvals += 1;
      if (approvals === 2) requestPause();
      return 'authorized' as const;
    }),
  };
  const options: MultiAgentWorkflowOptions = {
    ...f.options,
    execution: { ...f.options.execution, remoteProcessing: true },
    consent,
    revalidateEvidence: async () =>
      (
        await connection.database.execute(
          "SELECT id FROM source_records WHERE id = 'source-0'",
        )
      ).rows.length === 1,
  };
  await requests.startRequest({
    id: 'request',
    sessionId: 'session',
    sessionVersion: 0,
    question: options.request,
    createdAt: '2026-11-14T00:00:00.000Z',
  });
  const persisted = await createConversationWorkflowContinuationStore(
    connection.database,
    { requestId: 'request', sessionId: 'session', sessionVersion: 0 },
  );
  const controller = new AbortController();
  return {
    ...f,
    options,
    requestsStore: requests,
    connection,
    persisted,
    controller,
    consent,
    bindPause: (pause: () => void) => {
      requestPause = pause;
    },
  };
}
