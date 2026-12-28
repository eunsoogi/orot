import {
  evidenceSpan,
  sourceRecord,
} from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createDailyReportStorage } from '../dailyReportStorage';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import {
  generated,
  result,
  session,
  type Fixture,
} from './savedResearchOverOneRecord';
import { saveNamedSummary, sharedWord } from './savedResultsInSearch';

export const documentId = 'cited-document';
const spanId = 'cited-span';

/** What a saved result was built on first. */
export const bases = ['record', 'document'] as const;
export type Basis = (typeof bases)[number];

/** The saved results that a visit question can cite, each with what it was
 * built on: the record itself, or another saved result over that record. */
export const citedResults = {
  summary: ['summary'],
  'summary on an answer': ['answer', 'summary'],
  'daily report': ['daily report'],
  research: ['research'],
  'research on an answer': ['answer', 'research'],
  answer: ['answer'],
  'answer on research': ['research', 'answer'],
  'answer on a summary': ['summary', 'answer'],
} as const;
export type CitedResult = keyof typeof citedResults;
type Kind = (typeof citedResults)[CitedResult][number];

/** How the app's own tools offer each kind to a model. */
export const offeredBy: Readonly<Record<Kind, string>> = {
  summary: 'local-generated-artifacts',
  'daily report': 'local-generated-artifacts',
  research: 'local-research-artifacts',
  answer: 'local-conversation-artifacts',
};
export const resultIds: Readonly<Record<Kind, string>> = {
  ...{ summary: 'saved-summary', 'daily report': 'saved-daily' },
  ...{ research: 'research-1', answer: 'saved-answer' },
};

async function sourceOver(f: Fixture, basis: Basis) {
  const at = '2026-10-01T01:00:00Z';
  if (basis === 'record')
    return { cited: f.personal as SavedSummarySource, at, row: f.inside };
  await f.repository.sourceRecords.create({
    ...sourceRecord(documentId),
    contentHash: 'sha256:' + 'd'.repeat(64),
  });
  await f.repository.evidenceSpans.create({
    ...evidenceSpan(spanId, documentId),
    locator: { kind: 'text_range', startOffset: 0, endOffset: 15 },
  });
  const row = (await f.repository.get('evidence_span', spanId))!;
  const revision = fingerprint(row);
  const cited = {
    reference: {
      ...f.personal.reference,
      ...{ sourceId: documentId, evidenceId: spanId },
      ...{ sourceRevision: revision, evidenceRevision: revision },
    },
    records: [{ kind: 'evidence_span', id: spanId, revision }],
  } as SavedSummarySource;
  return { cited, at, row };
}

async function saveDaily(
  f: Fixture,
  { cited, at, row }: Awaited<ReturnType<typeof sourceOver>>,
) {
  if (!('records' in cited)) throw new Error('A daily report cites a record.');
  const [record] = cited.records;
  const storage = createDailyReportStorage(f.db);
  const requestedAt = '2026-10-02T12:00:00Z';
  const calendar = createDailyReportCalendarWindow({
    ...{ localDate: '2026-10-01', timeZone: 'UTC', requestedAt },
  });
  if (calendar.status !== 'ready') throw new Error('No synthetic day.');
  await storage.lookup(calendar.context.identity);
  const named = { source: 'manual', recordId: record!.id };
  const context = createDailyReportContext(
    calendar.context,
    {
      revision: 'snapshot',
      ...(await readHealthContextGeneration(f.db)),
      records: [
        {
          ...{ ...named, revision: record!.revision },
          ...{ occurrence: { startInclusive: at }, ingestedAt: row.ingestedAt },
        },
      ],
      coverage: [],
    } as never,
    { providerId: 'local', modelId: 'fixture' },
  );
  const saved = await storage.save({
    ...{ runId: resultIds['daily report'], context, mode: { kind: 'initial' } },
    lineage: [
      {
        ...{ ...named, kind: record!.kind, localId: record!.id },
        revision: record!.revision,
      },
    ],
    result: {
      status: 'completed',
      report: {
        ...{ schemaVersion: 1, identity: context.identity },
        generatedAt: '2026-10-02T12:01:00Z',
        observations: [
          { text: `${sharedWord} daily`, sourceReferences: [named] },
        ],
        ...{ supportedContext: [], coverage: [], followUpQuestions: [] },
      },
    },
  } as never);
  expect(saved).toMatchObject({ status: 'saved' });
}

const savers = {
  async summary(f: Fixture, source: SavedSummarySource) {
    const id = resultIds.summary;
    await saveNamedSummary(f, id, source);
    const saved = await f.summaryStorage.read(id);
    return generated('generated_summary', id, 'symptom_summary', saved);
  },
  async answer(f: Fixture, source: SavedSummarySource) {
    const id = resultIds.answer;
    await f.save(id, {
      ...{ question: sharedWord, answer: `${sharedWord} answer` },
      ...{ sources: [source], citations: [source.reference] },
    } as never);
    const saved = await f.storage.read(id);
    return generated('generated_conversation', id, 'conversation_turn', saved);
  },
  async research(f: Fixture, source: SavedSummarySource) {
    const storage = createResearchArtifactStorage(f.db);
    await storage.append(
      [{ ...result([source]), generatedText: `${sharedWord} research` }],
      ...([await storage.currentGeneration(), undefined, session] as const),
    );
    return generated(
      ...(['generated_research', resultIds.research] as const),
      ...(['research_web_explanation', await storage.read(1)] as const),
    );
  },
};

/** Save one result and everything that it was built on, down to the record. */
export async function saveCitedResult(
  f: Fixture,
  name: CitedResult,
  basis: Basis,
) {
  const first = await sourceOver(f, basis);
  let source = first.cited;
  for (const kind of citedResults[name])
    if (kind === 'daily report') await saveDaily(f, first);
    else source = (await savers[kind](f, source)) as SavedSummarySource;
}
