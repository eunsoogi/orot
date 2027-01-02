import '../../../test-support/mocks/conversationExecution';
import { pairRows } from '../../../test-support/pairRows';
import { createConversationArtifactTool } from '../../aiFeatures/integration/conversationArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchArtifactTool } from '../../aiFeatures/integration/researchArtifactTool';
import {
  deletionMarkTables,
  markDeleted,
} from '../../aiFeatures/integration/testSupport/deletionMarks';
import { createSummaryArtifactTool } from '../../conversationTools/summaryArtifactTool';
import { deleteInApp } from '../testSupport/recordDeletions';
import { saveOtherRecord } from '../testSupport/savedReportOverTwoRecords';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  generated,
  result,
  saveResearch,
  session,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';
import {
  saveNamedSummary,
  searchPages,
  sharedWord,
} from '../testSupport/savedResultsInSearch';

const omission = 'Some saved AI results could not be included.';
const mark = (f: Fixture, table: (typeof deletionMarkTables)[number]) =>
  markDeleted(f.db, table, 'inside', 'health_observation');
const summaryTools = [
  ['a model', false],
  ['the continued list on the screen', true],
] as const;
const cases = pairRows(summaryTools, deletionMarkTables).map(
  ([[reader, referenceOnly], table]) => [reader, table, referenceOnly] as const,
);

test.each(cases)(
  'a summary search for %s leaves out only the summary of a record marked in %s',
  (_reader, table, referenceOnly) =>
    withSavedReports(
      async f => {
        const other = await saveOtherRecord(f);
        await saveNamedSummary(f, 'unrelated', other);
        await saveNamedSummary(f, 'affected', f.personal);
        await mark(f, table);
      },
      async opened => {
        const pages = await searchPages(opened.data, (data, registry) =>
          createSummaryArtifactTool(data, registry, { referenceOnly }),
        );
        expect(pages.map(page => page.ids)).toEqual([['unrelated']]);
        expect(pages[0]!.batch.coverage).toMatchObject([
          { gaps: [omission], truncated: true, returnedCount: 1 },
        ]);
        expect(JSON.stringify(pages)).not.toContain('affected');
      },
    ),
);

test.each([
  ['the result limit', false, { limit: 2 }],
  ['the result limit, on the screen', true, { limit: 2 }],
  // One full summary fits; the search resumes after the last one it returned.
  ['the size limit', false, { bytes: 2048 }],
] as const)(
  'pages cut by %s return every unrelated summary once',
  (_cut, referenceOnly, limits) =>
    withSavedReports(
      async f => {
        const other = await saveOtherRecord(f);
        for (const [id, source] of [
          ['7-affected', f.personal],
          ['6-kept', other],
          ['5-affected', f.personal],
          ['4-kept', other],
          ['3-affected', f.personal],
          ['2-affected', f.personal],
          ['1-kept', other],
        ] as const)
          await saveNamedSummary(f, id, source);
        await mark(f, 'agent_memory_removed_sources');
      },
      async opened => {
        const pages = await searchPages(
          opened.data,
          (data, registry) =>
            createSummaryArtifactTool(data, registry, { referenceOnly }),
          limits,
        );
        expect(pages.length).toBeGreaterThan(2);
        expect(pages.flatMap(page => page.ids)).toEqual([
          '6-kept',
          '4-kept',
          '1-kept',
        ]);
        expect(JSON.stringify(pages)).not.toContain('affected');
      },
    ),
);

test('a mark that is set while summaries are searched still refuses the page', () =>
  withSavedReports(
    async f => {
      const other = await saveOtherRecord(f);
      await saveNamedSummary(f, 'unrelated', other);
      await saveNamedSummary(f, 'affected', f.personal);
    },
    async opened => {
      const findIdentifiers = async () => {
        await markDeleted(
          opened.database,
          'agent_memory_removed_sources',
          'inside',
          'health_observation',
        );
        return [];
      };
      Object.assign(opened.data, { findIdentifiers });
      await expect(
        searchPages(opened.data, createSummaryArtifactTool),
      ).rejects.toThrow('A saved summary changed during search.');
    },
  ));

/** Results over the record itself, over a summary or an answer or research
 * that used it, and one over another record. */
async function saveChains(f: Fixture) {
  const other = await saveOtherRecord(f);
  const { research, source } = await saveResearch(f);
  await saveNamedSummary(f, 'used-summary', f.personal);
  const summary = generated(
    'generated_summary',
    'used-summary',
    'symptom_summary',
    await f.summaryStorage.read('used-summary'),
  );
  const answer = generated(
    'generated_conversation',
    'typed',
    'conversation_turn',
    await f.storage.read('typed'),
  );
  const inputs = { record: f.personal, summary, answer, research: source };
  for (const [name, input] of [
    ...Object.entries(inputs),
    ['unrelated', other],
  ] as const) {
    await f.save(`answer-${name}`, {
      answer: `${sharedWord} answer over ${name}`,
      sources: [input],
      citations: [input.reference],
    });
    await research.append(
      [
        {
          ...result([input]),
          requestKey: name,
          generatedText: `${sharedWord} research over ${name}`,
        },
      ],
      await research.currentGeneration(),
      undefined,
      session,
    );
  }
}

test.each(deletionMarkTables)(
  'searches of answers and research leave out only what used a record marked in %s',
  table =>
    withSavedReports(saveChains, async ({ data, database }) => {
      const answers = await data.conversationArtifactDiscovery!(
        new LocalEvidenceReferenceRegistry(),
      );
      const catalogs = [answers, await data.researchArtifactDiscovery!()];
      const matches = async () => {
        const counts = [];
        for (const catalog of catalogs)
          counts.push(
            (await catalog.search({ query: sharedWord, limit: 8 })).items
              .length,
          );
        return counts;
      };
      Object.assign(data, { loadStaleArtifacts: async () => [] });
      expect(await matches()).toEqual([5, 5]);
      await markDeleted(database, table, 'inside', 'health_observation');
      const search = async (createTool: Parameters<typeof searchPages>[1]) =>
        (await searchPages(data, createTool)).flatMap(page => page.ids);
      expect(await search(createConversationArtifactTool)).toEqual([
        'answer-unrelated',
      ]);
      expect(
        await search((...input) =>
          createConversationArtifactTool(...input, { referenceOnly: true }),
        ),
      ).toEqual(['answer-unrelated']);
      expect(await search(createResearchArtifactTool)).toEqual(['research-6']);
    }),
);

test('a saved summary opened by its link shows the same after a deletion that stopped and one that finished', async () => {
  const shown: unknown[] = [];
  for (const remove of [
    async () => {},
    (f: Fixture) => mark(f, 'agent_memory_removed_sources'),
    deleteInApp,
  ])
    await withSavedReports(
      async f => {
        await saveResearch(f);
        await saveNamedSummary(f, 'direct', f.personal);
        await remove(f);
      },
      async opened => {
        const summaries = await opened.data.summaryArtifactDiscovery!(
          new LocalEvidenceReferenceRegistry(),
        );
        const views = [];
        for (const id of ['direct', 'health-summary', 'built-summary'])
          views.push(await summaries.openSaved!(id));
        shown.push(views);
      },
    );
  const [before, stopped, finished] = shown;
  expect(stopped).toEqual(finished);
  expect(stopped).toEqual(before);
  expect(stopped).toMatchObject([
    {
      status: 'available',
      document: { analysis: { hypotheses: [{ supportingEvidence: [] }] } },
    },
    { status: 'available' },
    { status: 'available' },
  ]);
});
