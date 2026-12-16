import {
  workflowResumeTableSql,
  workflowResumeRemovedSql,
  workflowResumeStoppedSql,
  workflowResumeCancelledSql,
} from './conversationWorkflowCatalogSql';
import type { SqlExecutor } from '@orot/storage';
import { cachedSchemaInstaller } from './schemaCookieReuse';

/** Uses the protected conversation database; deletion removes private manifests atomically. */
export async function setupConversationWorkflowResume(sql: SqlExecutor) {
  await sql.execute(workflowResumeTableSql);
  await sql.execute(workflowResumeRemovedSql);
  // Explicit Stop preserves the question but irrevocably retires this graph owner.
  await sql.execute(workflowResumeStoppedSql);
  // Invalidation cannot leave resumable private inputs behind.
  await sql.execute(workflowResumeCancelledSql);
}

export const ensureConversationWorkflowResumeSchema = cachedSchemaInstaller(
  setupConversationWorkflowResume,
  {
    names: [
      'conversation_workflow_resumes',
      'conversation_resume_request_removed',
      'conversation_resume_request_stopped',
      'conversation_resume_request_cancelled',
    ],
  },
);
