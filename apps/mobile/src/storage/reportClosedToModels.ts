import type { SqlDatabase } from '@orot/storage';
import { readClosedToModelUse } from './closedToModelUse';
import { ensureConversationArtifactSchema } from './conversationArtifactSchemaAdmission';

/** Whether no model may read this saved summary or research. The check follows
 * what the report was built on through the catalog of saved answers, so that
 * catalog is prepared first. */
export async function readReportClosedToModels(
  database: SqlDatabase,
  kind: 'generated_summary' | 'generated_research',
  id: string,
) {
  await ensureConversationArtifactSchema(database);
  return (await readClosedToModelUse(database, [id], kind)).has(id);
}
