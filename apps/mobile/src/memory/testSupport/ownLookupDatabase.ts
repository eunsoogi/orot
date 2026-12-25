import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { localE5NativeBackend } from '../../rag/localE5NativeBackend';
import * as secureDatabase from '../../storage/secureDatabase';

/** Make this synthetic database the one the app opens. Every text gets the
 * same vector: ranking never hides an item that a lookup may return. */
export function ownLookupDatabase(
  database: SqlDatabase,
  records: RecordRepository,
) {
  const { dimension } = LOCAL_EMBEDDING_IDENTITY;
  const vector = Array.from({ length: dimension }, () =>
    Math.sqrt(1 / dimension),
  );
  jest
    .mocked(localE5NativeBackend.embedBatch)
    .mockImplementation(async texts => texts.map(() => vector));
  const secure = jest.mocked(secureDatabase);
  secure.openLocalAgentMemoryDatabase.mockResolvedValue(database);
  secure.openLocalStorage.mockResolvedValue(records as never);
  secure.isCurrentLocalAgentMemoryDatabase.mockImplementation(
    owner => owner === database,
  );
  secure.isCurrentLocalRecordRepository.mockImplementation(
    owner => (owner as unknown) === records,
  );
}
