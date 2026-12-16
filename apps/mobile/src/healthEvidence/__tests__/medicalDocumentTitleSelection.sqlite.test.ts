// Host SQLite coverage: naming a whole imported file name selects only that
// document. All titles and values are synthetic.
import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../testSupport/localEvidenceTestSupport';
import { readEvidenceCandidates } from '../evidenceCandidates';
import { readRankedEvidencePage } from '../rankedEvidencePages';
import { readMedicalDocumentCoverage } from '../medicalDocumentCoverage';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';

const documentSpans = (
  result: Awaited<ReturnType<typeof readEvidenceCandidates>>,
) =>
  result.candidates
    .filter(entry => entry.kind === 'evidence_span')
    .map(entry => entry.record.id);

test('a query naming a whole file name admits only that document, also in the excluded count', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    // Several files share the word 자료 and the same test name.
    const files = [
      [
        '00000000-0000-4000-8000-000000000051',
        '자료-FIRST.pdf',
        '2035-03-01T00:00:00+00:00',
      ],
      [
        '00000000-0000-4000-8000-000000000052',
        '자료-LAST.pdf',
        '2035-03-31T00:00:00+00:00',
      ],
      [
        '00000000-0000-4000-8000-000000000053',
        '자료-BEFORE.pdf',
        '2035-02-28T00:00:00+00:00',
      ],
      [
        '00000000-0000-4000-8000-000000000054',
        '자료-END.pdf',
        '2035-04-01T00:00:00+00:00',
      ],
    ] as const;
    const spans: string[] = [];
    for (const [id, title, effectiveAt] of files) {
      const document = syntheticCheckupDocument(id, title);
      spans.push(document.sections[0]!.id);
      await saveSyntheticDocument(database, document, effectiveAt);
    }
    for (const query of [
      '자료-FIRST.pdf',
      '자료-first',
      '3월에 받은 자료-FIRST.pdf 요약',
    ])
      expect(
        documentSpans(await readEvidenceCandidates(database, query)),
      ).toEqual([spans[0]]);
    const inMarch = await readEvidenceCandidates(
      database,
      '자료-FIRST.pdf',
      undefined,
      {
        timeRange: {
          fromInclusive: '2035-03-01T00:00:00.000Z',
          toExclusive: '2035-04-01T00:00:00.000Z',
        },
      },
    );
    expect(documentSpans(inMarch)).toEqual([spans[0]]);
    // Other files are neither admitted nor counted as excluded related documents.
    expect(inMarch.documentNotes).toEqual([]);
    // Without a whole title, shared words still find every related file.
    expect(
      documentSpans(
        await readEvidenceCandidates(database, '자료 공복혈당'),
      ).sort(),
    ).toEqual([...spans].sort());
  } finally {
    close();
  }
});

test('builds reusable SQLite title eligibility lists for ranking and period coverage', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const files = [
      ['61', 'trial-med-base.pdf', '2034-12-25T00:00:00Z'],
      ['62', 'trial-med-base-recheck.pdf', '2035-03-03T00:00:00Z'],
      ['63', 'trial-med-other.pdf', '2035-03-04T00:00:00Z'],
    ] as const;
    const ids: string[] = [];
    for (const [tail, title, at] of files) {
      const document = syntheticCheckupDocument(
        `00000000-0000-4000-8000-0000000000${tail}`,
        title,
      );
      ids.push(document.sections[0]!.id);
      await saveSyntheticDocument(database, document, at);
    }
    const scope = {
      selection: 'medical_documents' as const,
      timeRange: {
        fromInclusive: '2035-03-01T00:00:00Z',
        toExclusive: '2035-04-01T00:00:00Z',
      },
    };
    const plans: string[][] = [];
    const executor = {
      execute: async (
        query: string,
        bindings?: Parameters<typeof database.execute>[1],
      ) => {
        const plan = await database.execute(
          `EXPLAIN QUERY PLAN ${query}`,
          bindings,
        );
        plans.push(plan.rows.map(row => String(row.detail)));
        return database.execute(query, bindings);
      },
    };
    const named = await readRankedEvidencePage(
      executor,
      'evidence_span',
      'trial-med-base-recheck.pdf',
      { scope },
    );
    expect(named.records.map(entry => entry.record.id)).toEqual([ids[1]]);
    const shared = await readRankedEvidencePage(
      executor,
      'evidence_span',
      'trial',
      { scope },
    );
    expect(shared.records).toEqual([]);
    const inRange = await readMedicalDocumentCoverage(executor, {
      query: 'trial-med-base-recheck.pdf',
      scope,
      documentCount: files.length,
      admitted: named.records,
    });
    expect(inRange.notes).toEqual([]);
    const outside = await readMedicalDocumentCoverage(executor, {
      query: 'trial-med-base.pdf',
      scope,
      documentCount: files.length,
      admitted: [],
    });
    expect(outside.notes).toEqual([
      '검사일이 요청한 기간 밖인 관련 의료 문서 1건은 반영하지 않았어요.',
    ]);
    expect(plans).toHaveLength(4);
    for (const plan of plans)
      expect(plan).toEqual(
        expect.arrayContaining([expect.stringMatching(/LIST SUBQUERY/)]),
      );
  } finally {
    close();
  }
});
