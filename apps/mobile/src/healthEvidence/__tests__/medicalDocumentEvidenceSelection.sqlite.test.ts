// Host SQLite coverage for how imported checkup documents reach AI feature
// inputs. All document names and values are synthetic.
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../testSupport/localEvidenceTestSupport';
import { readEvidenceCandidates } from '../evidenceCandidates';
import { readCurrentEvidenceChunks } from '../currentEvidenceChunks';
import {
  SYNTHETIC_IMPORTED_AT,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';

const march = {
  fromInclusive: '2035-03-01T00:00:00.000Z',
  toExclusive: '2035-04-01T00:00:00.000Z',
};

async function withDatabase(
  run: (
    database: ReturnType<typeof createHealthEvidenceTestDatabase>['database'],
  ) => Promise<void>,
) {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    await run(database);
  } finally {
    close();
  }
}

const documentSpans = (
  result: Awaited<ReturnType<typeof readEvidenceCandidates>>,
) =>
  result.candidates
    .filter(entry => entry.kind === 'evidence_span')
    .map(entry => entry.record.id);

test('a matching query admits the checkup and its chunk names title and unknown exam date', async () => {
  await withDatabase(async database => {
    const document = syntheticCheckupDocument();
    await saveSyntheticDocument(database, document);
    const result = await readEvidenceCandidates(database, '콜레스테롤');
    expect(documentSpans(result)).toEqual([document.sections[0]!.id]);
    const [chunk] = await readCurrentEvidenceChunks(database, [
      { kind: 'evidence_span', id: document.sections[0]!.id },
    ]);
    expect(chunk!.text.startsWith('medical_document: ')).toBe(true);
    expect(JSON.parse(chunk!.text.slice('medical_document: '.length))).toEqual({
      title: 'synthetic-checkup.pdf',
      examDate: null,
      examDateStatus: 'unknown',
      importedAt: SYNTHETIC_IMPORTED_AT,
      lines: document.sections[0]!.text.split('\n'),
    });
    expect(chunk!.metadata.effectiveTime).toBeNull();
  });
});

test('the document title also matches, and an unrelated query admits no document', async () => {
  await withDatabase(async database => {
    const document = syntheticCheckupDocument(
      undefined,
      'synthetic-annual-checkup.pdf',
    );
    await saveSyntheticDocument(database, document);
    expect(
      documentSpans(await readEvidenceCandidates(database, 'annual')),
    ).toEqual([document.sections[0]!.id]);
    expect(
      documentSpans(await readEvidenceCandidates(database, '수면 패턴')),
    ).toEqual([]);
  });
});

test('dates, IDs and file types in the query do not admit an unrelated document', async () => {
  await withDatabase(async database => {
    // Imported in March 2035 with a March exam date, but about something else.
    const ankle = syntheticCheckupDocument(
      '00000000-0000-4000-8000-000000000031',
      'synthetic-ankle-note.pdf',
      '발목 굽힘 24도 (합성 예시)',
    );
    const target = syntheticCheckupDocument(
      '00000000-0000-4000-8000-000000000032',
      '자료-FIRST.pdf',
    );
    await saveSyntheticDocument(database, ankle, '2035-03-05T00:00:00+09:00');
    await saveSyntheticDocument(database, target);
    for (const scope of [undefined, { timeRange: march }])
      expect(
        documentSpans(
          await readEvidenceCandidates(
            database,
            '2035-03 아밀라아제',
            undefined,
            scope,
          ),
        ),
      ).toEqual([]);
    expect(
      documentSpans(await readEvidenceCandidates(database, '자료-FIRST.pdf')),
    ).toEqual([target.sections[0]!.id]);
    expect(
      documentSpans(await readEvidenceCandidates(database, ankle.id)),
    ).toEqual([]);
  });
});

test('a period keeps date-unknown documents, labelled, and excludes confirmed dates outside it with a reason', async () => {
  await withDatabase(async database => {
    const unknown = syntheticCheckupDocument(
      '00000000-0000-4000-8000-00000000000a',
    );
    const inside = syntheticCheckupDocument(
      '00000000-0000-4000-8000-00000000000b',
    );
    const outside = syntheticCheckupDocument(
      '00000000-0000-4000-8000-00000000000c',
    );
    await saveSyntheticDocument(database, unknown);
    await saveSyntheticDocument(database, inside, '2035-03-05T00:00:00+09:00');
    await saveSyntheticDocument(database, outside, '2034-11-20T00:00:00+09:00');
    const result = await readEvidenceCandidates(
      database,
      '콜레스테롤',
      undefined,
      { timeRange: march },
    );
    expect(documentSpans(result).sort()).toEqual(
      [unknown.sections[0]!.id, inside.sections[0]!.id].sort(),
    );
    expect(result.documentNotes).toEqual([
      '검사일이 요청한 기간 밖인 관련 의료 문서 1건은 반영하지 않았어요.',
      '검사일이 확인되지 않은 의료 문서는 기간 안인지 알 수 없어 검사일 미확인으로 표시했어요.',
    ]);
    const [insideChunk] = await readCurrentEvidenceChunks(database, [
      { kind: 'evidence_span', id: inside.sections[0]!.id },
    ]);
    expect(insideChunk!.text).toContain('"examDate":"2035-03-05"');
    expect(insideChunk!.text).toContain('"examDateStatus":"user_confirmed"');
  });
});

test('the overview view does not read documents and says so', async () => {
  await withDatabase(async database => {
    await saveSyntheticDocument(database, syntheticCheckupDocument());
    const result = await readEvidenceCandidates(database, '', undefined, {
      selection: 'health_overview',
    });
    expect(documentSpans(result)).toEqual([]);
    expect(result.documentNotes).toEqual([
      '건강 개요 보기에는 가져온 의료 문서가 포함되지 않아요. 문서는 관련 주제로 따로 검색해야 해요.',
    ]);
  });
});

test('the document-only selection excludes recording excerpts and other record kinds', async () => {
  await withDatabase(async database => {
    const document = syntheticCheckupDocument();
    await saveSyntheticDocument(database, document);
    const repository = createRecordRepository(database);
    await repository.put('source_record', {
      id: 'synthetic-recording',
      ingestedAt: SYNTHETIC_IMPORTED_AT,
      effectiveAt: SYNTHETIC_IMPORTED_AT,
      recordedAt: SYNTHETIC_IMPORTED_AT,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      sourceKind: 'audio_recording',
    });
    await repository.put('evidence_span', {
      id: 'synthetic-recording-span',
      ingestedAt: SYNTHETIC_IMPORTED_AT,
      provenance: {
        origin: 'imported',
        sourceRecordIds: ['synthetic-recording'],
      },
      reviewState: { status: 'unreviewed' },
      sourceRecordId: 'synthetic-recording',
      text: '콜레스테롤 이야기를 나눈 합성 녹음 메모',
      locator: { kind: 'text_range', startOffset: 0, endOffset: 10 },
    });
    await repository.put('symptom_entry', {
      id: 'synthetic-symptom',
      status: 'active',
      effectiveAt: SYNTHETIC_IMPORTED_AT,
      ingestedAt: SYNTHETIC_IMPORTED_AT,
      recordedAt: SYNTHETIC_IMPORTED_AT,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      description: '콜레스테롤 관련 합성 증상 메모',
    });
    const result = await readEvidenceCandidates(
      database,
      '콜레스테롤',
      undefined,
      { selection: 'medical_documents' },
    );
    expect(
      result.candidates.map(entry => `${entry.kind}:${entry.record.id}`),
    ).toEqual([`evidence_span:${document.sections[0]!.id}`]);
    // The match rule applies to imported documents only; recording excerpts keep their ranking.
    expect(
      documentSpans(await readEvidenceCandidates(database, '수면 패턴')),
    ).toEqual(['synthetic-recording-span']);
  });
});
