import { sourcesOpen } from '../testSupport/sourcesOpen';
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { protectedSqlRead } from '../../../storage/guardedMutationBoundary';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';
import { healthObservation } from '../testSupport/personalEvidenceTestSupport';

test('stock paired redaction projects the same personal evidence and index with one pass each', async () => {
  await withMigratedConnection(openOpSqliteFileQueue(), async f => {
    const repository = createRecordRepository(f.database);
    for (let index = 0; index < 16; index++) {
      const row = healthObservation(
        'synthetic-record-' + index,
        [],
        70 + index,
      );
      if (row.kind !== 'health_observation')
        throw Error('Invalid synthetic row.');
      await repository.put(row.kind, row.record);
    }
    let chunkSql = 0;
    let identifierStatements = 0;
    const rankedChunks: unknown[] = [];
    f.observeSubmit(sql => {
      if (sql.includes('AS exact_identifier_candidates'))
        identifierStatements++;
      if (
        /FROM health_observations r WHERE r\.id (?:= \?|IN \()[^]*?AND/.test(
          sql,
        ) &&
        !sql.includes('ORDER BY')
      ) {
        expect(protectedSqlRead(sql)).toBe(true);
        chunkSql++;
      }
    });
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(f.database),
      repository: createLocalHealthEvidenceRepository(f.database),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: {
        index: async () => {},
        search: async (_query, chunks, limit = 8) => {
          rankedChunks.push(chunks);
          return chunks.slice(0, limit).map(chunk => ({
            chunk,
            score: 1,
            lexicalRank: 1,
            vectorRank: 1,
          }));
        },
      },
    };
    async function run(stockPair: boolean) {
      const registry = new LocalEvidenceReferenceRegistry();
      const redact = registry.redactText.bind(registry);
      let actualPasses = 0;
      jest.spyOn(registry, 'redactText').mockImplementation(raw => {
        actualPasses++;
        return redact(raw);
      });
      if (stockPair)
        jest
          .spyOn(registry, 'addSearchPair')
          .mockImplementation((input, ...options) => {
            const item = registry.add(input);
            return {
              item,
              chunk: registry.toSearchChunk(
                item,
                input.indexText ?? input.content,
                ...options,
              ),
            };
          });
      const tool = toolsFor(undefined, data, registry, 6, true, 'rag').find(
        candidate => candidate.id === 'local-personal-records',
      );
      if (!tool) throw Error('Missing stock personal-record tool.');
      const found = await tool.search({
        operationRunId: 'synthetic-query-cost',
        operationKey: 'personal',
        input: { query: 'weight' },
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 6,
        maxPayloadBytes: 64 * 1024,
        signal: new AbortController().signal,
      });
      const snapshot = registry.snapshot();
      const beforeLate = { actualPasses };
      const same = 'Known synthetic arbitrary proof marker 가나다';
      expect(registry.redactText(same)).toBe(same);
      registry.registerSensitiveIdentifier('가나다');
      expect(registry.redactText(same)).not.toBe(same);
      return { found, snapshot, ...beforeLate };
    }
    const stock = await run(true);
    const transientReuse = await run(false);
    expect(stock.found).toEqual(transientReuse.found);
    expect(stock.snapshot).toEqual(transientReuse.snapshot);
    expect(rankedChunks).toHaveLength(2);
    expect(rankedChunks[0]).toEqual(rankedChunks[1]);
    // The index keeps the stored values and a model reads words, so both forms
    // of the 16 records need their own pass and a pair can share none.
    expect(stock.actualPasses - transientReuse.actualPasses).toBe(0);
    expect(chunkSql).toBe(4);
    expect(identifierStatements).toBe(8);
  });
});

test('paired projection keeps overlapping, non-ASCII and repeated identifiers byte-exact and owner-local', async () => {
  const raw = '근거: 진료 / 기록 및 진료. 진료 / 기록';
  const origin = {
    sourceKind: 'personal_record' as const,
    sourceId: '진료 / 기록',
    sourceRevision: 'rev',
    evidenceId: '진료',
    evidenceRevision: 'rev',
    effectiveTime: null,
    reviewState: 'reviewed' as const,
    locator: { kind: 'synthetic' },
  };
  let current = true;
  const input = {
    reference: origin,
    content: raw,
    validate: async () => current,
    readSource: async () =>
      current
        ? {
            status: 'available' as const,
            document: { sourceKind: 'personal_record' as const, records: [] },
          }
        : { status: 'changed' as const },
  };
  const before = new LocalEvidenceReferenceRegistry();
  const item = before.add(input);
  const chunk = before.toSearchChunk(item, raw, { status: 'unreviewed' });
  const after = new LocalEvidenceReferenceRegistry();
  const paired = after.addSearchPair(input, { status: 'unreviewed' });
  expect(paired).toEqual({ item, chunk });
  expect(paired.item.content).toBe(
    '근거: local-id-1 및 local-id-2. local-id-1',
  );
  expect(after.localSearchChunk(paired.chunk)).toEqual(
    before.localSearchChunk(chunk),
  );
  expect(after.snapshot()).toEqual(before.snapshot());
  expect(() => before.localSearchChunk(paired.chunk)).toThrow('outside');
  expect(
    await sourcesOpen(after, [paired.item], new AbortController().signal),
  ).toBe(true);
  current = false;
  expect(
    await sourcesOpen(after, [paired.item], new AbortController().signal),
  ).toBe(false);
  const rawLater = raw + ' 신규 용어';
  expect(after.redactText(rawLater)).toContain('신규 용어');
  after.registerSensitiveIdentifier('신규 용어');
  expect(after.redactText(rawLater)).not.toContain('신규 용어');
});
