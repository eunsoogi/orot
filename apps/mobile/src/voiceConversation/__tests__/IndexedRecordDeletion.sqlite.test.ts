import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import { STORAGE_TABLES, type RecordKind, type RecordMap } from '@orot/storage';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { vectorStoreChunks } from '../../storage/ragVectorStoreEvidence';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { SqlCipherVectorStore } from '../../storage/sqlCipherVectorStore';
import { savedMemoryWords } from '../../memory/testSupport/savedMemoryWords';
import { deleteExactAgentMemory } from '../../storage/agentMemoryExactDeletion';
import { reviewedMemoryChunkId } from '../../storage/reviewedMemoryIdentity';
import { recordMarkers } from '../testSupport/everyLookupKind';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { openLookupCall } from '../testSupport/openLookupCall';

type Write = {
  vector: number[];
  document: Parameters<SqlCipherVectorStore['addVectors']>[1][number];
};

async function withCapturedLookup(
  run: (context: {
    fixture: Awaited<ReturnType<typeof lookupCallStore>>;
    call: Awaited<ReturnType<typeof openLookupCall>>;
    index: SqlCipherVectorStore['addVectors'];
    writes: Write[];
  }) => Promise<void>,
) {
  const fixture = await lookupCallStore();
  const call = await openLookupCall();
  const index = SqlCipherVectorStore.prototype.addVectors;
  const writes: Write[] = [];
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
    await run({ fixture, call, index, writes });
  } finally {
    capture.mockRestore();
    call.close();
    fixture.close();
  }
}

// Each real stored kind is independently seeded: deleting a parent cannot
// silently turn a later child's test into a missing-fixture positive.
const cases = Object.keys(recordMarkers) as RecordKind[];
test('the index-deletion matrix names every stored record kind', () => {
  expect(cases.sort()).toEqual(Object.keys(STORAGE_TABLES).sort());
});
test.each(cases)(
  'a delayed actual lookup index write is rejected after deleting %s',
  async kind => {
    await withCapturedLookup(async ({ fixture, call, index, writes }) => {
      const marker = recordMarkers[kind][0]!;
      const stored = (await fixture.records.list(kind)).filter(record =>
        JSON.stringify(record).includes(marker),
      );
      expect(stored).toHaveLength(1);
      const id = stored[0]!.id;
      const span =
        kind === 'evidence_span'
          ? (stored[0] as RecordMap['evidence_span'])
          : undefined;
      const siblingText = 'Independent same-document span';
      const sibling = span && {
        ...span,
        id: 'independent-sibling-span',
        text: siblingText,
        locator: {
          kind: 'text_range' as const,
          startOffset: 1000,
          endOffset: 1000 + siblingText.length,
        },
      };
      if (sibling) {
        await fixture.records.put('evidence_span', sibling);
        expect(
          (
            await call.ask(conversationToolIds.records, { query: siblingText })
          ).items.some(item => item.content.includes(siblingText)),
        ).toBe(true);
      }
      const before = await call.ask(conversationToolIds.records, {
        query: marker,
      });
      expect(before.items.some(item => item.content.includes(marker))).toBe(
        true,
      );
      const exact = writes.filter(({ document }) => {
        const metadata = document.metadata;
        return kind === 'source_record'
          ? metadata.sourceId === id
          : metadata.evidenceId === id;
      });
      expect(exact.length).toBeGreaterThan(0);
      if (kind === 'transcript_segment') {
        // Transcript revisions are only deletable with their parent recording.
        await expect(fixture.records.delete(kind, id)).rejects.toThrow(
          'Transcript revisions cannot be deleted independently',
        );
        const source = (stored[0] as RecordMap['transcript_segment'])
          .recordingSourceId;
        expect(await fixture.records.delete('source_record', source)).toBe(
          true,
        );
        expect(await fixture.records.get('source_record', source)).toBeNull();
      } else {
        expect(await fixture.records.delete(kind, id)).toBe(true);
      }
      expect(await fixture.records.get(kind, id)).toBeNull();
      const writer = new SqlCipherVectorStore(
        { modelIdentity: LOCAL_EMBEDDING_IDENTITY } as never,
        fixture.database,
      );
      for (const late of exact)
        await expect(
          index.call(writer, [late.vector], [late.document]),
        ).rejects.toThrow('Removed evidence');
      if (sibling && span) {
        expect(
          await fixture.records.get('source_record', span.sourceRecordId),
        ).not.toBeNull();
        expect(await fixture.records.get('evidence_span', sibling.id)).toEqual(
          sibling,
        );
        const peer = writes.find(
          ({ document }) => document.metadata.evidenceId === sibling.id,
        );
        expect(peer).toBeDefined();
        expect(
          await writer.similaritySearchVectorWithScore(peer!.vector, 2, {
            candidates: vectorStoreChunks([
              ...exact.map(late => late.document),
              peer!.document,
            ]),
          }),
        ).toEqual([[peer!.document, expect.any(Number)]]);
        await expect(
          index.call(writer, [peer!.vector], [peer!.document]),
        ).resolves.toEqual([peer!.document.id]);
        expect(
          (
            await call.ask(conversationToolIds.records, { query: siblingText })
          ).items.some(item => item.content.includes(siblingText)),
        ).toBe(true);
        expect(
          (
            await call.ask(conversationToolIds.records, { query: marker })
          ).items.some(item => item.content.includes(marker)),
        ).toBe(false);
      }
    });
  },
  90_000,
);

// Every indexed saved-memory subtype found by the app's real lookup tools.
// The original record of a projected history or reviewed question can remain.
test.each([
  'confirmedHistory',
  'typedHistory',
  'statement',
  'reviewedQuestions',
  'rememberedStatement',
  'replyPreference',
  'routine',
  'routineAndStatement',
] as const)(
  'retiring the indexed %s Memory does not re-admit its old candidate',
  async kind =>
    withCapturedLookup(async ({ fixture, call, index, writes }) => {
      const marker = savedMemoryWords[kind];
      expect(
        (
          await call.ask(conversationToolIds.memory, { query: marker })
        ).items.some(item => item.content.includes(marker)),
      ).toBe(true);
      const exact = writes.filter(
        ({ document }) =>
          document.pageContent.includes(marker) &&
          document.id ===
            reviewedMemoryChunkId(String(document.metadata.evidenceId)),
      );
      expect(exact).toHaveLength(1);
      const late = exact[0]!;
      const id = String(late.document.metadata.evidenceId);
      const { rows } = await fixture.database.execute(
        'SELECT record_json FROM agent_memory_records WHERE id=?',
        [id],
      );
      expect(rows).toHaveLength(1);
      expect(
        await deleteExactAgentMemory(
          fixture.database,
          id,
          String(rows[0]?.record_json),
          () => true,
        ),
      ).toBe(true);
      expect(
        (
          await fixture.database.execute(
            'SELECT chunk_id FROM rag_embeddings WHERE chunk_id=?',
            [reviewedMemoryChunkId(id)],
          )
        ).rows,
      ).toEqual([]);
      const writer = new SqlCipherVectorStore(
        { modelIdentity: LOCAL_EMBEDDING_IDENTITY } as never,
        fixture.database,
      );
      expect(
        await writer.similaritySearchVectorWithScore(late.vector, 1, {
          candidates: vectorStoreChunks([late.document]),
        }),
      ).toEqual([]);
      await expect(
        index.call(writer, [late.vector], [late.document]),
      ).rejects.toThrow('Removed evidence');
    }),
  90_000,
);
