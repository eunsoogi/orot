import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  lookupModels,
  modelLookups,
} from '../../memory/testSupport/modelLookups';
import { savedMemoryWords } from '../../memory/testSupport/savedMemoryWords';
import { deleteExactAgentMemory } from '../../storage/agentMemoryExactDeletion';
import { SqlCipherVectorStore } from '../../storage/sqlCipherVectorStore';
import { lookupCallStore } from '../testSupport/lookupCallStore';

test.each(['on the device', 'in the cloud'] as const)(
  'Conversation %s refuses a statement-memory index write retained before deletion',
  async route => {
    const fixture = await lookupCallStore();
    const index = SqlCipherVectorStore.prototype.addVectors;
    const writes: {
      vector: number[];
      document: Parameters<SqlCipherVectorStore['addVectors']>[1][number];
    }[] = [];
    const capture = jest
      .spyOn(SqlCipherVectorStore.prototype, 'addVectors')
      .mockImplementation(async function (
        this: SqlCipherVectorStore,
        vectors,
        documents,
      ) {
        documents.forEach((document, at) =>
          writes.push({ vector: vectors[at]!, document }),
        );
        return index.call(this, vectors, documents);
      });
    try {
      const text = savedMemoryWords.statement;
      const has = async () => {
        const result = await modelLookups(lookupModels[route], [text]);
        expect(result.failed).toEqual([]);
        return result.found.some(
          item =>
            item.tool === conversationToolIds.memory &&
            item.content.includes(text),
        );
      };
      expect(await has()).toBe(true);
      const late = writes.find(({ document }) =>
        document.pageContent.includes(text),
      );
      expect(late).toBeDefined();
      const { rows } = await fixture.database.execute(
        'SELECT id, record_json FROM agent_memory_records WHERE record_json LIKE ?',
        [`%${text}%`],
      );
      expect(rows).toHaveLength(1);
      expect(
        await deleteExactAgentMemory(
          fixture.database,
          String(rows[0]?.id),
          String(rows[0]?.record_json),
          () => true,
        ),
      ).toBe(true);
      expect(await has()).toBe(false);
      const writer = new SqlCipherVectorStore(
        { modelIdentity: LOCAL_EMBEDDING_IDENTITY } as never,
        fixture.database,
      );
      await expect(
        index.call(writer, [late!.vector], [late!.document]),
      ).rejects.toThrow('Removed evidence cannot be indexed again.');
      expect(await has()).toBe(false);
    } finally {
      capture.mockRestore();
      fixture.close();
    }
  },
  90_000,
);
