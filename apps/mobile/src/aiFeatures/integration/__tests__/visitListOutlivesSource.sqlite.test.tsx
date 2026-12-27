import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { runMigrations } from '@orot/storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  listGeneratedReports,
  listRecentMaterial,
} from '../../../generatedReports/catalog';
import { prepareOtherCatalogRemoval } from '../../../generatedReports/otherCatalogExclusions';
import { readSelected } from '../../../generatedReports/readSelectedGeneratedReport';
import { t } from '../../../i18n';
import { ManualVisitRecords } from '../../../ragConversation/ManualVisitRecords';
import { createManualVisitRecords } from '../../../ragConversation/manualVisitRecordService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerSavedSpanCitation } from '../savedVisitQuestionCitation';
import {
  keptSourceId,
  removedSourceId,
  savedAnswer,
  withVisitListOverSource,
  type DeletedSourceKind,
} from '../testSupport/visitListOverDeletedSource';

jest.mock('../../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

type Fixture = Parameters<Parameters<typeof withVisitListOverSource>[1]>[0];
const kinds: DeletedSourceKind[] = ['document', 'recording'];
const signal = () => new AbortController().signal;
const texts = (rows: readonly { questionText: string }[]) =>
  rows.map(row => row.questionText);

const visitRow = async (f: Fixture) =>
  (await listGeneratedReports(f.database, undefined, true)).find(
    row => row.origin === 'visit',
  );

/** Open the list from Records with every reader of its sources refused. */
async function openInRecords(f: Fixture) {
  const row = await visitRow(f);
  if (!row) return null;
  const refused = async () => {
    throw new Error('Showing the saved list must open no source data.');
  };
  const detail = await readSelected(f.database, row, signal(), {
    data: refused,
    records: async () => f.records,
  });
  return detail?.visitQuestions;
}

const tapLink = (f: Fixture, spanId: string) => {
  const registry = new LocalEvidenceReferenceRegistry();
  const link = registerSavedSpanCitation({
    spanId,
    registry,
    records: f.records,
    sourceReader: f.evidence,
  });
  return registry.readSource(link, signal(), 'saved-source');
};

test.each(kinds)(
  'the reviewed list and its answer outlive a deleted %s in At a Glance and Records',
  kind =>
    withVisitListOverSource(kind, async f => {
      // The database comes from the version that deleted the list.
      await f.usePreviousTriggers();
      f.reopen();
      await runMigrations(f.database);
      expect((await f.removeSource()).sourceDeleted).toBe(true);
      f.reopen();

      const shown = await f.load();
      expect(shown).toMatchObject({
        status: 'ready',
        restorationWarning: false,
      });
      expect(shown.status === 'ready' && texts(shown.questions)).toEqual(
        texts(f.questions),
      );
      expect(texts((await openInRecords(f)) ?? [])).toEqual(texts(f.questions));
      expect(
        (await listRecentMaterial(f.database)).map(row => row.origin),
      ).toContain('visit');
      const [first] = await createManualVisitRecords(f.database).load(
        appointment.id,
      );
      expect(first?.records).toEqual([f.answer]);

      expect(await tapLink(f, 'removed-span')).toEqual({ status: 'missing' });
      expect(await tapLink(f, 'kept-span')).toMatchObject({
        status: 'available',
      });
      expect(await f.records.sourceRecords.get(removedSourceId)).toBeNull();
      expect(await f.records.evidenceSpans.get('removed-span')).toBeNull();
      expect(await f.records.sourceRecords.get(keptSourceId)).not.toBeNull();
    }),
);

test.each(kinds)(
  'after a %s is deleted, no model or tool read gets the question or its answer',
  kind =>
    withVisitListOverSource(kind, async f => {
      const offered = async () => {
        const { records } = await f.evidence.readInventory();
        return records
          .filter(({ kind: row }) => row.startsWith('visit_question'))
          .map(({ record }) => record.id)
          .sort();
      };
      expect(await offered()).toEqual(
        [f.answer.id, 'question-1', 'question-2'].sort(),
      );
      expect(await f.load(true)).toMatchObject({ status: 'ready' });
      await f.removeSource();
      expect(await offered()).toEqual(['question-2']);
      expect(
        await f.evidence.readRecord('visit_question', 'question-1', signal()),
      ).toBeNull();
      expect(await f.load(true)).toMatchObject({
        status: 'error',
        failureReason: 'missing_citation_source',
      });
      // A new answer to the kept question stays out of use as well.
      const service = createManualVisitRecords(f.database);
      await service.edit({
        id: f.answer.id,
        expectedRevision: 1,
        answer: '고친 합성 답변이에요.',
      });
      expect(await offered()).toEqual(['question-2']);
    }),
);

test('the person changes and clears the answer on the kept list', () =>
  withVisitListOverSource('document', async f => {
    await f.removeSource();
    await render(
      <ManualVisitRecords
        appointmentId={appointment.id}
        open={async () => createManualVisitRecords(f.database)}
      />,
    );
    const save = async (text: string) => {
      await fireEvent.press(
        await screen.findByText(t('visitQuestions.manual.actions.edit')),
      );
      await fireEvent.changeText(
        screen.getByLabelText(t('visitQuestions.manual.answer.label')),
        text,
      );
      await fireEvent.press(
        screen.getByText(t('visitQuestions.manual.actions.save')),
      );
    };
    expect(await screen.findByText(savedAnswer)).toBeVisible();
    await save('고친 합성 답변이에요.');
    expect(await screen.findByText('고친 합성 답변이에요.')).toBeVisible();
    await save('');
    expect(
      await screen.findByText(t('visitQuestions.manual.answer.empty')),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    const [first] = await createManualVisitRecords(f.database).load(
      appointment.id,
    );
    expect(first?.records).toMatchObject([{ answer: null, revision: 3 }]);
  }));

test('deleting the kept list removes it and detaches the answer as before', () =>
  withVisitListOverSource('document', async f => {
    await f.removeSource();
    const row = await visitRow(f);
    const remove = await prepareOtherCatalogRemoval(f.database, row!, {
      current: () => true,
      confirmProtected: async () => true,
    });
    expect(await remove?.()).toBe(true);
    f.reopen();
    expect(await visitRow(f)).toBeUndefined();
    expect(await f.records.list('visit_question')).toEqual([]);
    const service = createManualVisitRecords(f.database);
    expect(await service.load(appointment.id)).toEqual([]);
    expect(
      await service.loadDeletedSourceAnswers(appointment.id),
    ).toMatchObject([
      { id: f.answer.id, answer: savedAnswer, questionText: '' },
    ]);
  }));
