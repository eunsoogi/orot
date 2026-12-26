import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createSummaryArtifactTool } from '../../conversationTools/summaryArtifactTool';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createDailyReportStorage } from '../dailyReportStorage';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { resultsClosedToMemory } from '../resultsClosedToMemory';
import type { Fixture } from './closingReasons';
import { sentenceData, type RecordSource } from './correctedSentences';
import { savedResultDiscoveries } from './savedResultDiscoveries';
import { generated, result, session } from './savedResearchOverOneRecord';
import { saveNamedSummary, sharedWord } from './savedResultsInSearch';

const text = `${sharedWord} synthetic text`;

/** Save each kind of AI result over one source, through its own storage. */
export const saveResult = {
  async summary(f: Fixture, source: RecordSource, id: string) {
    await saveNamedSummary(f, id, source);
    const saved = await f.summaryStorage.read(id);
    return generated('generated_summary', id, 'symptom_summary', saved);
  },
  async daily(f: Fixture, source: RecordSource, id: string) {
    const storage = createDailyReportStorage(f.db);
    const calendar = createDailyReportCalendarWindow({
      localDate: '2026-10-01',
      timeZone: 'UTC',
      requestedAt: '2026-10-02T12:00:00Z',
    });
    if (calendar.status !== 'ready') throw new Error('The day is not over.');
    await storage.lookup(calendar.context.identity);
    // A Daily Summary names what it used without the recording behind it.
    const used = source.records.filter(
      ({ id: one }) => one === source.reference.evidenceId,
    );
    const context = createDailyReportContext(
      calendar.context,
      {
        revision: 'synthetic',
        coverage: [],
        ...(await readHealthContextGeneration(f.db)),
        records: used.map(({ kind, id: recordId, revision }) => ({
          ...{ source: kind, recordId, revision },
          occurrence: { startInclusive: '2026-10-01T01:00:00.000Z' },
          ingestedAt: '2026-10-02T00:00:00.000Z',
        })),
      } as never,
      { providerId: 'local', modelId: 'fixture' },
    );
    const { kind, id: recordId } = used.at(-1)!;
    const saved = await storage.save({
      ...{ runId: id, context, mode: { kind: 'initial' } },
      lineage: used.map(({ kind: one, id: localId, revision }) => ({
        ...{ source: one, kind: one, recordId: localId, localId, revision },
      })),
      result: {
        status: 'completed',
        report: {
          ...{ schemaVersion: 1, identity: context.identity },
          generatedAt: '2026-10-02T12:01:00Z',
          observations: [
            { text, sourceReferences: [{ source: kind, recordId }] },
          ],
          ...{ supportedContext: [], coverage: [], followUpQuestions: [] },
        },
      },
    } as never);
    expect(saved).toEqual({ status: 'saved' });
    return generated('generated_summary', id, 'daily_report', saved);
  },
  async answer(f: Fixture, source: RecordSource, id: string) {
    const over = { sources: [source], citations: [source.reference] };
    await f.save(id, { ...over, answer: text });
    const saved = await f.storage.read(id);
    return generated('generated_conversation', id, 'conversation_turn', saved);
  },
  async research(f: Fixture, source: RecordSource, key: string) {
    const storage = createResearchArtifactStorage(f.db);
    await storage.append(
      [{ ...result([source]), requestKey: key, generatedText: text }],
      await storage.currentGeneration(),
      undefined,
      session,
    );
    const { rows } = await f.db.execute(
      'SELECT max(id) AS id FROM research_artifacts',
    );
    const id = Number(rows[0]!.id);
    return generated(
      'generated_research',
      `research-${id}`,
      'research_web_explanation',
      await storage.read(id),
    );
  },
};
export type ResultKind = keyof typeof saveResult;
export const resultKinds = Object.keys(saveResult) as ResultKind[];
export type SavedResult = ReturnType<typeof generated>;

const reportTable = {
  generated_summary: ['symptom_summary_runs', 'id'],
  generated_conversation: ['conversation_artifacts', 'id'],
  generated_research: ['research_artifacts', "'research-' || id"],
} as const;

export const resultState = {
  /** The receipt that a change writes, before anything reads the result. */
  marked: async ({ db }: Pick<Fixture, 'db'>, { kind, id }: SavedResult) => {
    const { rows } = await db.execute(
      `SELECT 1 FROM saved_report_source_edits WHERE report_kind = ?1 AND report_id = ?2
        UNION SELECT 1 FROM conversation_artifact_withdrawn_sources
          WHERE ?1 = 'generated_conversation' AND artifact_id = ?2`,
      [kind, id],
    );
    return rows.length > 0;
  },
  /** The stored row of the result, with its text. */
  row: async ({ db }: Pick<Fixture, 'db'>, { kind, id }: SavedResult) => {
    const [table, key] = reportTable[kind];
    return (await db.execute(`SELECT * FROM ${table} WHERE ${key} = ?`, [id]))
      .rows;
  },
  /** Whether a new result or a memory may still rest on it. */
  open: async ({ db }: Pick<Fixture, 'db'>, { kind, id }: SavedResult) =>
    !(await (await resultsClosedToMemory(db))(kind, [id])).has(id),
  /** Whether the tool that finds saved results gives its text to a model. */
  read: async (f: Fixture, { kind, id }: SavedResult) => {
    const data = sentenceData(f.db);
    const { storage, summaryStorage: summaries } = f;
    const research = createResearchArtifactStorage(f.db);
    const find = savedResultDiscoveries(
      f.db,
      { storage, summaries, research },
      () => data,
    );
    const registry = new LocalEvidenceReferenceRegistry();
    const { signal } = new AbortController();
    const read = async () => {
      if (kind === 'generated_summary') {
        const tool = createSummaryArtifactTool(
          Object.assign(data, find),
          registry,
        );
        const found = await tool.search({
          ...{ operationRunId: 'run', operationKey: 'key', signal },
          ...{ input: { query: sharedWord }, resultLimit: 8 },
          ...{ maxPayloadBytes: 200_000 },
          allowedScope: { sourceKinds: ['generated_artifact'] },
        });
        const items = 'status' in found ? [] : found.items;
        return items.filter(item => registry.resolve(item)?.sourceId === id);
      }
      if (kind === 'generated_research')
        return (await find.researchArtifactDiscovery()).read(id);
      return (await find.conversationArtifactDiscovery(registry)).read(id);
    };
    const found = await read().catch(() => null);
    return JSON.stringify(found).includes(sharedWord);
  },
};
