import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import {
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import {
  expectShown,
  generated,
  openRecordLink,
  result,
  saveResearch,
  session,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';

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
        expect((await openRecordLink(opened)).source).toMatchObject({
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
      expect((await openRecordLink(opened)).source).toMatchObject({
        status: 'available',
        document: { metadata: { id: 'health-summary' } },
      });
      expect(await opened.research.read(1)).toBeNull();
    },
  ));

test('research built on edited research opens down to the current record', () =>
  withSavedReports(
    async f => {
      const { research, source } = await saveResearch(f);
      await research.append(
        [{ ...result([source]), requestKey: 'outer' }],
        await research.currentGeneration(),
        undefined,
        session,
      );
      const outer = generated(
        'generated_research',
        'research-2',
        'research_web_explanation',
        await research.read(2),
      );
      await f.save('outer', {
        answer: savedAnswer,
        entryIntent: 'possibilities',
        sources: [outer],
        citations: [outer.reference],
      });
      await derived(f);
    },
    async opened => {
      await expectShown(opened);
      expect(await opened.research.read(2)).toBeNull();
      const inner = await openRecordLink(opened, undefined, 'outer');
      expect(inner.source).toMatchObject({
        status: 'available',
        document: { metadata: { id: 'research-1' } },
      });
      expect(
        (await openRecordLink(opened, inner.link, 'outer')).source,
      ).toMatchObject({
        status: 'available',
        document: { records: [{ record: { id: 'inside' } }] },
      });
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
      expect((await openRecordLink(opened)).source).toEqual({
        status: 'missing',
      });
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
      expect(await opened.conversation('report').catch(() => null)).toBeNull();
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
