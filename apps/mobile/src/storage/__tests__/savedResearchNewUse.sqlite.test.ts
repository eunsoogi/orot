import '../../../test-support/mocks/conversationExecution';
import {
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
} from '@orot/storage';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { VisitQuestion } from '@orot/domain';
import { createResearchArtifactDiscovery } from '../../aiFeatures/integration/researchArtifactDiscovery';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { bookmarksKeptForDisplayOnly } from '../savedReportSourceEdits';
import { visitGeneratedSourcesAvailable } from '../visitGeneratedSourcePolicy';
import { visitPeriodEvidenceAvailable } from '../visitPeriodEvidencePolicy';
import { deleteInApp } from '../testSupport/recordDeletions';
import { saveOtherRecord } from '../testSupport/savedReportOverTwoRecords';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  expectShown,
  openRecordLink,
  saveResearch,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';

const changes: [string, (f: Fixture) => Promise<unknown>][] = [
  [
    'edited',
    f =>
      f.repository.put('health_observation', {
        ...f.inside,
        provenance: { ...f.inside.provenance, origin: 'derived' },
      }),
  ],
  ['deleted', deleteInApp],
];
const at = '2026-10-05T00:00:00.000Z';
const memory: PersistedMemoryRecord = {
  id: 'research-memory',
  text: 'Synthetic reviewed research',
  vector: new Float32Array([1]),
  tags: [],
  entities: [],
  importance: 0.5,
  createdAt: 1,
  reinforcements: 0,
  meta: {
    provenance: {
      sourceIds: ['generated-artifact:generated_research:research-1'],
      reviewState: 'human_reviewed',
    },
  },
};

test.each(changes)(
  'a visit question on research stays saved but gives no evidence once the record is %s',
  (_, change) =>
    withSavedReports(
      async f => {
        const { source } = await saveResearch(f);
        const question: VisitQuestion = {
          id: 'research-question',
          appointmentId: 'appointment-1',
          questionText: 'Synthetic question on research',
          rationale: 'Synthetic reason',
          priority: 'important',
          position: 1,
          evidenceSpanIds: [],
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          provenance: { origin: 'derived', sourceRecordIds: [source.id] },
          reviewState: { status: 'unreviewed' },
          generatedArtifactSources: [
            {
              kind: 'generated_research',
              type: 'research_web_explanation',
              id: source.id,
              revision: source.revision,
            },
          ],
        };
        await f.repository.put('visit_question', question);
        await createVisitQuestionRecordRepository(f.db).saveManual({
          appointmentId: 'appointment-1',
          questionId: question.id,
          expectedQuestionRevision: (await readVisitQuestionRevision(
            f.db,
            question.id,
          ))!,
          answer: 'Synthetic answer',
        });
        const record = (await f.repository.get('visit_question', question.id))!;
        expect(
          await visitPeriodEvidenceAvailable(f.db, {
            kind: 'visit_question',
            record,
          }),
        ).toBe(true);
        await change(f);
      },
      async opened => {
        const { database, repository } = opened;
        const [question] = (await repository.list('visit_question')).filter(
          item => item.id === 'research-question',
        );
        const [official] = await repository.list('visit_question_record');
        expect(official).toMatchObject({ answer: 'Synthetic answer' });
        // The saved question keeps its text for the person.
        expect(
          await visitGeneratedSourcesAvailable(
            database,
            question!.generatedArtifactSources,
          ),
        ).toBe(true);
        expect(
          await visitPeriodEvidenceAvailable(database, {
            kind: 'visit_question',
            record: question!,
          }),
        ).toBe(false);
        expect(
          await visitPeriodEvidenceAvailable(database, {
            kind: 'visit_question_record',
            record: official!,
          }),
        ).toBe(false);
        // Closing the question to new use hides no saved report.
        await expectShown(opened);
      },
    ),
);

test.each(changes)(
  'a memory saved from research is not recalled once the record is %s',
  (_, change) =>
    withSavedReports(
      async f => {
        await saveResearch(f);
        const memories = new SqlCipherAgentMemoryStorage(f.db);
        await memories.append(memory);
        expect(await memories.load()).toMatchObject([{ id: memory.id }]);
        await change(f);
      },
      async opened => {
        await expectShown(opened);
        const memories = new SqlCipherAgentMemoryStorage(opened.database);
        expect(await memories.load()).toEqual([]);
      },
    ),
);

test.each(changes)(
  'a locked device never calls research missing after its record is %s',
  (_, change) =>
    withSavedReports(
      async f => {
        await saveResearch(f);
        await change(f);
      },
      async opened => {
        const device = { locked: true };
        const whenUnlocked = <T>(work: () => Promise<T>) =>
          device.locked
            ? Promise.reject(new Error('Protected data is unavailable.'))
            : work();
        const { database } = opened;
        const research = createResearchArtifactStorage({
          execute: (sql, binds) =>
            whenUnlocked(() => database.execute(sql, binds)),
          transaction: work => whenUnlocked(() => database.transaction(work)),
        } as typeof database);
        Object.assign(opened.data, {
          researchArtifactDiscovery: async () =>
            createResearchArtifactDiscovery(research),
        });
        // Before the first unlock, and again after the result was opened.
        for (let round = 0; round < 2; round++) {
          device.locked = true;
          expect(await opened.tapFirstSource('report')).toEqual({
            status: 'unavailable',
          });
          device.locked = false;
          await expectShown(opened);
        }
      },
    ),
);

test.each(changes)(
  'another owner or conversation opens nothing after the record is %s',
  (_, change) =>
    withSavedReports(
      async f => {
        await saveResearch(f, f.personal, await saveOtherRecord(f));
        await change(f);
      },
      async opened => {
        const { link } = await openRecordLink(opened, undefined, 'report', 1);
        const foreign = await opened.storage.readSessionPresentationMany(
          'foreign',
          0,
          ['report'],
        );
        expect(JSON.stringify(foreign)).not.toContain('First');
        opened.state.owner = false;
        for (const target of [undefined, link])
          await expect(
            opened.tapFirstSource('report', 0, target),
          ).rejects.toThrow();
        await expect(opened.records('report')).rejects.toThrow();
        await expect(opened.conversation('report')).rejects.toThrow();
      },
    ),
);

test.each(changes)(
  'a bookmarked report on research is not attachable once the record is %s',
  (_, change) => {
    const kept = (db: Fixture['db']) =>
      bookmarksKeptForDisplayOnly(db, [
        { kind: 'health_summary', id: 'built-summary' },
      ]);
    return withSavedReports(
      async f => {
        await saveResearch(f);
        expect(await kept(f.db)).toEqual(new Set());
        await change(f);
      },
      async opened =>
        expect(await kept(opened.database)).toEqual(new Set(['built-summary'])),
    );
  },
);
