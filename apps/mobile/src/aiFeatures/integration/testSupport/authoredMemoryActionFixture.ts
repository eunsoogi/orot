import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { conversationAuthoredMemoryAction } from '../conversationAuthoredMemoryAction';
import type { AiFeatureLocalData } from '../localData';

export const statement = '라일락 프로젝트의 데모는 매주 금요일이에요.';
export const question = `${statement} 앞으로도 이 일정을 잊지 않았으면 해요.`;
export const proposal = { statement };
export const operation = {
  operationRunId: 'authored-run',
  operationKey: 'tool-1',
};

/** The authored-statement save alone, over the real protected write. */
export async function authoredMemoryActionFixture({
  allow = true,
  persisted = question,
  version = 4,
}: { allow?: boolean; persisted?: string; version?: number } = {}) {
  const f = await openMigratedConnection(createHealthEvidenceTestDatabase());

  await f.database.execute(
    'CREATE TABLE conversation_artifact_sessions (id TEXT PRIMARY KEY, version INTEGER, hidden INTEGER)',
  );
  await f.database.execute(
    'CREATE TABLE conversation_requests (id TEXT PRIMARY KEY, session_id TEXT, session_version INTEGER, question TEXT, status TEXT)',
  );
  await f.database.execute(
    "INSERT INTO conversation_artifact_sessions VALUES ('session', 4, 0)",
  );
  await f.database.execute(
    "INSERT INTO conversation_requests VALUES ('request', 'session', 4, ?, 'active')",
    [persisted],
  );
  const confirmHistorySave = jest.fn(async () => allow);
  const save = jest.fn(
    (
      input: Parameters<typeof saveConversationHealthHistory>[1],
      signal: AbortSignal,
    ) => saveConversationHealthHistory(f.database, input, signal),
  );
  let current = true;
  const observer = {
    inputOrigin: 'composer' as const,
    retentionSession: { id: 'session', version },
    retentionRequestId: 'request',
    confirmHistorySave,
  };
  const data = {
    saveConversationHistory: save,
    confirmAuthoredMemoryTerminal: (
      input: Parameters<typeof confirmAuthoredMemoryTerminal>[1],
      signal: AbortSignal,
    ) => confirmAuthoredMemoryTerminal(f.database, input, signal),
  } as unknown as AiFeatureLocalData;
  let notify: () => void = () => {};
  const unwatch = jest.fn();
  const terminal = {
    runId: operation.operationRunId,
    owner: {
      providerId: 'synthetic-tools',
      modelId: 'synthetic',
      current: () => current,
      recheck: async () => current,
      watch(listener: () => void) {
        notify = listener;
        return unwatch;
      },
    },
  };
  const boundary = (
    automatic?: Parameters<
      typeof conversationAuthoredMemoryAction
    >[0]['automatic'],
  ) =>
    conversationAuthoredMemoryAction({
      data,
      observer,
      question,
      terminal,
      automatic,
    });
  return {
    ...f,
    confirmHistorySave,
    save,
    observer,
    data,
    terminal,
    unwatch,
    notify: () => notify(),
    boundary,
    retire: () => {
      current = false;
    },
    notes: createManualHistoryRepository(f.database),
  };
}

export function invocation(signal: AbortSignal, input = proposal) {
  return { input, signal, ...operation };
}
