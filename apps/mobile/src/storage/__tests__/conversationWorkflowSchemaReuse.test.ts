import {
  createLangGraphCheckpointStorage,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { setupConversationSteering } from '../conversationSteeringSchema';
import { ensureConversationWorkflowResumeSchema } from '../conversationWorkflowResumeSchema';
import { setupConversationWorkflowCheckpointGuards } from '../conversationWorkflowCheckpointGuards';

function recording(database: SqlDatabase) {
  const statements: string[] = [];
  let transactions = 0;
  const wrap = (executor: SqlExecutor): SqlExecutor => ({
    ...executor,
    execute: (sql, parameters) => {
      statements.push(sql);
      return executor.execute(sql, parameters);
    },
  });
  const facade: SqlDatabase = {
    ...database,
    ...wrap(database),
    transaction: operation => {
      transactions++;
      return database.transaction(tx => operation({ ...tx, ...wrap(tx) }));
    },
  };
  return {
    facade,
    take() {
      const taken = { statements: statements.splice(0), transactions };
      transactions = 0;
      return taken;
    },
  };
}

const ddlCount = (statements: string[]) =>
  statements.filter(sql => /^\s*(CREATE|DROP|ALTER)\b/i.test(sql)).length;

async function triggerNames(database: SqlDatabase) {
  return (
    await database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
    )
  ).rows.map(row => String(row.name));
}

test('workflow resume, checkpoint guards, steering, and checkpoint tables skip DDL on preinstalled or unchanged schemas', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    // A fresh facade simulates a reopened connection over an already-installed DB.
    const db = recording(f.connection.database);
    await createLangGraphCheckpointStorage(db.facade).ensureSchema();
    await ensureConversationWorkflowResumeSchema(db.facade);
    await setupConversationWorkflowCheckpointGuards(db.facade);
    await setupConversationSteering(db.facade);
    const first = db.take();
    expect(first.transactions).toBe(0);
    expect(ddlCount(first.statements)).toBe(0);

    // Warm repeat hits the schema-version cookie without touching sqlite_master.
    await createLangGraphCheckpointStorage(db.facade).ensureSchema();
    await ensureConversationWorkflowResumeSchema(db.facade);
    await setupConversationWorkflowCheckpointGuards(db.facade);
    await setupConversationSteering(db.facade);
    const warm = db.take();
    expect(warm.transactions).toBe(0);
    expect(ddlCount(warm.statements)).toBe(0);
    expect(warm.statements.some(sql => sql.includes('sqlite_master'))).toBe(
      false,
    );
  } finally {
    f.connection.close();
  }
});

test('dropping a workflow trigger or checkpoint table forces full reinstallation', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const db = recording(f.connection.database);
    await setupConversationSteering(db.facade);
    const beforeTriggers = await triggerNames(f.connection.database);

    await f.connection.database.execute(
      'DROP TRIGGER steering_request_completed',
    );
    await f.connection.database.execute(
      'DROP TRIGGER conversation_resume_request_cancelled',
    );
    await f.connection.database.execute(
      'DROP TRIGGER conversation_workflow_removed',
    );
    db.take();

    await ensureConversationWorkflowResumeSchema(db.facade);
    await setupConversationWorkflowCheckpointGuards(db.facade);
    await setupConversationSteering(db.facade);
    const repaired = db.take();
    expect(repaired.transactions).toBe(3);
    expect(ddlCount(repaired.statements)).toBeGreaterThan(0);
    expect(await triggerNames(f.connection.database)).toEqual(beforeTriggers);
  } finally {
    f.connection.close();
  }
});
