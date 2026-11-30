import { ensureConversationArtifactSchema } from './conversationArtifactSchemaAdmission';

type SecureDatabase = typeof import('./secureDatabase');
declare const require: (path: './secureDatabase') => SecureDatabase;

/** Share archive readiness only through the canonical encrypted primary. Do
 * not start schema work on independent readers or unrelated startup callers. */
export async function openLocalConversationArchiveDatabase() {
  const secure = require('./secureDatabase');
  const database = await secure.openLocalAgentMemoryDatabase();
  const assertCurrent = () => {
    if (!secure.isCurrentLocalAgentMemoryDatabase(database))
      throw new Error('Conversation archive database owner retired.');
  };
  assertCurrent();
  await ensureConversationArtifactSchema(database);
  assertCurrent();
  return database;
}
