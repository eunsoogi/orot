import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import {
  savedAnswer,
  savedAt,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
const text = 'Saved synthetic web explanation';
const result = (inputSources: readonly SavedSummarySource[]) => ({
  requestKey: 'saved-request',
  createdAt: savedAt,
  originFeature: 'symptom_summary',
  originSession: 'selected',
  providerId: 'synthetic-provider',
  modelId: 'synthetic-model',
  source: {
    kind: 'public_web_search' as const,
    status: 'historical_snapshot' as const,
    retrievedAt: savedAt,
    sources: [{ title: 'Synthetic', url: 'https://example.org' }],
  },
  generatedText: text,
  inputSources,
});
const session = { id: 'selected', version: 0 };

const generated = (
  kind: 'generated_research' | 'generated_summary',
  id: string,
  type: string,
  saved: unknown,
) => {
  const revision = fingerprint(saved);
  return {
    kind,
    id,
    revision,
    reference: {
      sourceKind: 'generated_artifact' as const,
      sourceId: id,
      evidenceId: id,
      sourceRevision: revision,
      evidenceRevision: revision,
      reviewState: 'unreviewed' as const,
      locator: { kind: 'generated_artifact', type },
      effectiveTime: null,
    },
  };
};

/** One research result over `input`, and a report, an ordinary answer and a
 * standalone summary that were built only on that result. */
async function saveResearch(
  f: Fixture,
  input: SavedSummarySource = f.personal,
) {
  const research = createResearchArtifactStorage(f.db);
  await research.append(
    [result([input])],
    await research.currentGeneration(),
    undefined,
    session,
  );
  const source = generated(
    'generated_research',
    'research-1',
    'research_web_explanation',
    await research.read(1),
  );
  const built = { sources: [source], citations: [source.reference] };
  await f.save('report', {
    ...built,
    answer: savedAnswer,
    entryIntent: 'possibilities',
  });
  await f.save('chat', built);
  await f.summaryStorage.append({
    ...f.saved,
    id: 'built-summary',
    sources: [source],
    analysis: {
      ...f.saved.analysis,
      hypotheses: f.saved.analysis.hypotheses.map(section => ({
        ...section,
        summary: 'Summary built on research',
        supportingEvidence: [source.reference],
        contraryEvidence: [],
      })),
    },
  });
  return { research, source };
}

const put = (f: Fixture, change: Partial<Fixture['inside']>) =>
  f.repository.put('health_observation', { ...f.inside, ...change });
const derived = (f: Fixture) =>
  put(f, { provenance: { ...f.inside.provenance, origin: 'derived' } });
const edits: Record<string, (f: Fixture) => Promise<unknown>> = {
  'a new value': f =>
    put(f, { value: { kind: 'quantity', amount: 82, unit: 'bpm' } }),
  'a new time': f => put(f, { effectiveAt: '2026-10-02T03:04:05.000Z' }),
  'a new origin': derived,
  'an edit that is undone': async f => {
    await derived(f);
    await put(f, {});
  },
};

async function expectShown(opened: Opened) {
  for (const id of ['report', 'chat'])
    expect(await opened.tapFirstSource(id)).toMatchObject({
      status: 'available',
      document: { research: { generatedText: text } },
    });
  expect(await opened.conversation('report')).toMatchObject({
    answer: savedAnswer,
  });
  expect(await opened.conversation('chat')).not.toBeNull();
  expect(await opened.records('report')).toContain('First');
  expect(await opened.records('built-summary')).toContain(
    'Summary built on research',
  );
  // Neither the text nor its source needs a model or a source check.
  expect(opened.unopened).not.toHaveBeenCalled();
}

/** The link to the cited record, inside the opened research result. */
async function openRecordLink(opened: Opened) {
  const parent = await opened.tapFirstSource('report');
  if (parent?.status !== 'available' || !('sources' in parent.document))
    throw new Error('The saved research did not open.');
  return opened.tapFirstSource('report', parent.document.sources[1]);
}

test.each(Object.entries(edits))(
  'a saved research result and what was built on it stay for display only after %s',
  (_name, change) =>
    withSavedReports(
      async f => {
        await saveResearch(f);
        await change(f);
      },
      async opened => {
        await expectShown(opened);
        const record = await opened.repository.get(
          'health_observation',
          'inside',
        );
        expect(await openRecordLink(opened)).toMatchObject({
          status: 'available',
          document: { records: [{ record }] },
        });

        const registry = new LocalEvidenceReferenceRegistry();
        const catalog = await opened.data.researchArtifactDiscovery!();
        expect(await catalog.read('research-1')).toBeNull();
        expect(await catalog.search({ query: '', limit: 10 })).toMatchObject({
          items: [],
        });
        const summaries = await opened.data.summaryArtifactDiscovery!(registry);
        expect(
          await summaries.read('built-summary').catch(() => null),
        ).toBeNull();
        for (const id of ['report', 'chat'])
          expect(await opened.storage.read(id).catch(() => null)).toBeNull();
      },
    ),
);

test('a closed result cannot be reused, and its rebuilt index keeps it closed', () =>
  withSavedReports(
    async f => {
      const { research, source } = await saveResearch(f);
      await edits['an edit that is undone']!(f);
      await expect(
        research.append(
          [result([f.personal])],
          await research.currentGeneration(),
          undefined,
          session,
        ),
      ).rejects.toThrow('removed');
      await expect(
        f.save('later', { sources: [source], citations: [source.reference] }),
      ).rejects.toThrow();
      await research.rebuildSearchIndex();
      expect((await research.search('', null, 10)).items).toEqual([]);
    },
    async opened => expectShown(opened),
  ));

test('a result built on an edited summary stays closed and readable', () =>
  withSavedReports(
    async f => {
      const id = 'health-summary';
      await saveResearch(
        f,
        generated(
          'generated_summary',
          id,
          'symptom_summary',
          await f.summaryStorage.read(id),
        ),
      );
      await derived(f);
    },
    async opened => {
      await expectShown(opened);
      expect(await openRecordLink(opened)).toMatchObject({
        status: 'available',
        document: { metadata: { id: 'health-summary' } },
      });
      expect(await opened.research.read(1)).toBeNull();
    },
  ));

test('only a removed record is reported as missing', () =>
  withSavedReports(
    async f => {
      await saveResearch(f);
      await derived(f);
    },
    async opened => {
      // Deleting a cited record still removes the result; take that rule away
      // to read a link whose record is gone.
      await opened.database.execute(
        'DROP TRIGGER research_input_health_observation_delete',
      );
      await opened.database.execute(
        "DELETE FROM health_observations WHERE id = 'inside'",
      );
      expect(await opened.tapFirstSource('report')).toMatchObject({
        status: 'available',
      });
      expect(await openRecordLink(opened)).toEqual({ status: 'missing' });
    },
  ));

test.each([
  ['the result', 'DELETE FROM research_artifacts WHERE id = 1'],
  [
    'its conversation',
    "DELETE FROM conversation_artifact_sessions WHERE id = 'selected'",
  ],
  ['the cited record', "DELETE FROM health_observations WHERE id = 'inside'"],
])('deleting %s removes a kept result and what was built on it', (_, sql) =>
  withSavedReports(
    async f => {
      await saveResearch(f);
      await derived(f);
    },
    async opened => {
      await expectShown(opened);
      await opened.database.execute(sql);
      expect(await opened.research.readSaved(1)).toBeNull();
      expect(
        await opened.conversation('report').catch(() => null),
      ).toBeNull();
      expect(await opened.records('built-summary')).toBe('not listed');
      const { rows } = await opened.database.execute(
        "SELECT 1 FROM saved_report_source_edits WHERE report_kind = 'generated_research'",
      );
      expect(rows).toEqual([]);
    },
  ),
);

test('a hidden conversation keeps its result out of view', () =>
  withSavedReports(
    async f => {
      await saveResearch(f);
      await derived(f);
    },
    async opened => {
      await opened.database.execute(
        "UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = 'selected'",
      );
      expect(await opened.research.readSaved(1)).toBeNull();
    },
  ));

test('opening an existing database replaces the rule that removed edited results', () => {
  const rows = async (db: Fixture['db']) =>
    (await db.execute('SELECT * FROM research_artifacts')).rows;
  let saved: Awaited<ReturnType<typeof rows>>;
  return withSavedReports(
    async f => {
      await saveResearch(f);
      await f.db.execute(
        'DROP TRIGGER research_input_health_observation_update',
      );
      await f.db.execute(
        'CREATE TRIGGER research_input_health_observation_update AFTER UPDATE ON health_observations BEGIN DELETE FROM research_artifacts; END',
      );
      await createResearchArtifactStorage(f.db).currentGeneration();
      saved = await rows(f.db);
      await derived(f);
    },
    async opened => {
      await expectShown(opened);
      expect(await rows(opened.database)).toEqual(saved);
    },
  );
});
