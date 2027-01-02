import type { DB } from '@op-engineering/op-sqlite';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationAnswerMemory } from '../conversationAnswerMemoryStore';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { transactionWithAdmission } from '../databaseAdmission';
import { prepareReportBookmarkWrite } from '../prepareReportBookmarkWrite';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  fixtureReceipt,
  gate,
} from '../testSupport/nativeTransactionOwnershipFixture';

test('queued report and answer-memory writes start zero BEGIN statements when invalidated in queue', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database, undefined, fixtureReceipt(f));
  const entered = gate();
  const release = gate();
  let allowed = true;
  const holder = owner.transaction(async () => {
    entered.release();
    await release.wait;
  });
  try {
    await entered.wait;
    const before = f.events.length;
    const reportBody = jest.fn(async () => {});
    const reportWrite = await prepareReportBookmarkWrite(
      owner,
      async () => {},
      () => allowed,
      async () => allowed,
    );
    expect(reportWrite).toBeDefined();
    const queuedReport = reportWrite!(reportBody);
    const answerStore = createConversationAnswerMemory(owner, async () => {});
    const queuedAnswer = answerStore.prepareAnswerMemory({
      id: 'prior',
      owner: { id: 's1', version: 0 },
      currentRequestId: 'req',
      current: () => allowed,
    });
    allowed = false;
    release.release();
    await Promise.all([holder, queuedReport, queuedAnswer]);
    expect(reportBody).not.toHaveBeenCalled();
    expect(f.events.slice(before).map(({ event }) => event)).toEqual([
      'COMMIT;',
    ]);
  } finally {
    release.release();
    await holder;
    await f.close();
  }
});

test('prepareReportBookmarkWrite refuses before BEGIN when current turns false synchronously without confirmProtected', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database, undefined, fixtureReceipt(f));
  const entered = gate();
  const release = gate();
  let current = true;
  const holder = owner.transaction(async () => {
    entered.release();
    await release.wait;
  });
  try {
    await entered.wait;
    const before = f.events.length;
    const body = jest.fn(async () => {});
    const write = await prepareReportBookmarkWrite(
      owner,
      async () => {},
      () => current,
    );
    const pending = write!(body);
    current = false;
    release.release();
    await Promise.all([holder, pending]);
    expect(body).not.toHaveBeenCalled();
    expect(f.events.slice(before).map(({ event }) => event)).toEqual([
      'COMMIT;',
    ]);
  } finally {
    release.release();
    await holder;
    await f.close();
  }
});

test('commitTerminal and confirmTerminalCommit start zero BEGIN statements once owner turns false', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database, undefined, fixtureReceipt(f));
  try {
    await prepareBorrowedDatabase(owner);
    const storage = createConversationArtifactStorage(owner);
    await storage.createSession('s1', await storage.currentGeneration());
    const prior = {
      id: 'a1',
      sessionId: 's1',
      sessionVersion: 0,
      createdAt: '2026-11-25T00:00:00.000Z',
      question: 'Q?',
    };
    const req = {
      ...prior,
      id: 'r1',
      createdAt: '2026-11-25T00:00:01.000Z',
      question: 'Save',
    };
    await storage.startRequest(prior);
    await storage.append({
      ...prior,
      providerId: 'p',
      modelId: 'm',
      answer: 'Body',
      status: 'complete',
      sources: [],
    });
    await storage.startRequest(req);
    let current = true;
    const op = {
      operationRunId: 'run-1',
      operationKey: 'tool-1',
      toolId: 'remember-conversation-answer' as const,
      toolVersion: '1' as const,
    };
    const prepared = await storage.prepareAnswerMemory(
      {
        id: 'a1',
        owner: { id: 's1', version: 0 },
        currentRequestId: 'r1',
        current: () => current,
      },
      op,
    );
    expect(prepared).toBeDefined();
    const before = f.events.length;
    current = false;
    await expect(prepared!.commitTerminal(op)).resolves.toBeUndefined();
    await expect(prepared!.confirmTerminalCommit(op)).resolves.toBeUndefined();
    expect(
      f.events.slice(before).filter(e => e.event.includes('BEGIN')),
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

test('transactionWithAdmission rolls back instead of committing when admission flips after BEGIN', async () => {
  const f = openOpSqliteFileQueue();
  const owner = guardedNativeDatabase(f.database, undefined, fixtureReceipt(f));
  const native = owner as unknown as DB;
  expect(native).toBeDefined();
  let calls = 0;
  try {
    const before = f.events.length;
    const body = jest.fn(async () => {});
    await transactionWithAdmission(owner, async () => ++calls === 1, body);
    expect(body).not.toHaveBeenCalled();
    expect(f.events.slice(before).map(({ event }) => event)).toEqual([
      'BEGIN TRANSACTION;',
      'ROLLBACK;',
    ]);
  } finally {
    await f.close();
  }
});
