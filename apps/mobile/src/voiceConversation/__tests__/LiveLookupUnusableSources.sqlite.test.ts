import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import { AppState } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import * as summaryDiscovery from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { lookupModels } from '../../memory/testSupport/modelLookups';
import { ownLookupDatabase } from '../../memory/testSupport/ownLookupDatabase';
import { withSavedReports } from '../../storage/testSupport/savedReportsOverOneRecord';
import {
  saveNamedSummary,
  sharedWord,
} from '../../storage/testSupport/savedResultsInSearch';
import { openLookupCall } from '../testSupport/openLookupCall';
import {
  createManualHistoryRepository,
  type RecordRepository,
} from '@orot/storage';
import { removeLegacySymptom } from '../../routes/legacySymptomDeletion';
import {
  answerCitingQuestion,
  citingQuestion,
  putDerivedFrom,
  removeCited,
  saveCitingQuestion,
  type Cited,
} from '../testSupport/citingQuestion';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { conversationLookup, everyLookup } from '../testSupport/recordLookups';

// Each case opens its own synthetic database and one call.
jest.setTimeout(60_000);

const { marker, answerMarker } = citingQuestion;
type CitedRow = Awaited<ReturnType<typeof saveCitingQuestion>>;

/** The deletion stops after it was committed and before the row is removed. */
const interruptDeletion = (records: RecordRepository, id: string) =>
  expect(
    removeLegacySymptom(
      records,
      { deleteSymptom: () => Promise.reject(new Error('interrupted')) },
      id,
    ),
  ).rejects.toThrow('interrupted');

async function citeInstead(records: RecordRepository, sourceId: string) {
  const question = (await records.get('visit_question', citingQuestion.id))!;
  await records.put('visit_question', {
    ...question,
    provenance: {
      ...question.provenance,
      sourceRecordIds: ['visit-9', sourceId],
    },
  });
}

const unusable: readonly {
  what: string;
  cited: Cited;
  change?: (records: RecordRepository, row: CitedRow) => Promise<unknown>;
}[] = [
  {
    what: 'a symptom whose deletion was interrupted',
    cited: 'a typed symptom',
    change: (records, { record }) => interruptDeletion(records, record.id),
  },
  {
    what: 'a deleted sample that a derived record still names',
    cited: 'a heart rate from Apple Health',
    async change(records, row) {
      await putDerivedFrom(records, row.record.provenance.sourceRecordIds[0]!);
      await removeCited(records, row);
    },
  },
  {
    what: 'a deleted measurement that a derived record still names',
    cited: 'a typed measurement',
    async change(records, row) {
      await putDerivedFrom(records, row.record.id);
      await removeCited(records, row);
    },
  },
  {
    what: 'the sample of a resting heart rate kept from AI',
    cited: 'a resting heart rate kept from AI',
  },
  {
    what: 'the row of a resting heart rate kept from AI',
    cited: 'a resting heart rate kept from AI',
    change: (records, { record }) => citeInstead(records, record.id),
  },
];

test.each(unusable)(
  'a question over $what is left out alone, with its answer',
  async ({ cited, change }) => {
    const store = await lookupCallStore();
    try {
      const row = await saveCitingQuestion(store.records, cited, 'visit-9');
      // An answer copies the sources that its question has at that time.
      if (cited === 'a resting heart rate kept from AI')
        await change?.(store.records, row);
      await answerCitingQuestion(store.database, 'visit-9');
      if (cited !== 'a resting heart rate kept from AI')
        await change?.(store.records, row);
      // Every lookup sends a result.
      for (const { text, count } of await everyLookup(true)) {
        expect(text).not.toContain(marker);
        expect(text).not.toContain(answerMarker);
        expect(count).toBeGreaterThan(1);
      }
    } finally {
      store.close();
    }
  },
);

test.each(['corrected', 'deleted'])(
  'a question over an entered history entry is returned until it is %s',
  async change => {
    const store = await lookupCallStore();
    try {
      await saveCitingQuestion(store.records, 'a typed measurement', 'visit-9');
      const history = createManualHistoryRepository(store.database);
      const entry = await history.create({
        kind: 'note',
        effectiveDate: { status: 'unknown' },
        title: 'Synthetic entry',
        details: 'Synthetic details',
      });
      await citeInstead(store.records, entry.id);
      const lookup = await conversationLookup('in the cloud');
      const items = await lookup.read(marker);
      expect(items.some(({ content }) => content.includes(marker))).toBe(true);

      if (change === 'deleted')
        expect(await history.delete(entry.id)).toBe(true);
      else
        await history.correct(entry.id, {
          kind: 'note',
          effectiveDate: { status: 'unknown' },
          title: 'Corrected synthetic entry',
          details: 'Synthetic details',
          correctionNote: 'Synthetic correction',
        });
      const after = await (
        await conversationLookup('in the cloud')
      ).read(marker);
      expect(after.some(({ content }) => content.includes(marker))).toBe(false);
      expect(after.length).toBeGreaterThan(1);
    } finally {
      store.close();
    }
  },
);

const modelReaders = Object.keys(lookupModels) as (keyof typeof lookupModels)[];

test.each([...modelReaders, 'voice' as const])(
  '%s leaves out only the summary whose period changed during the first lookup',
  async reader => {
    const peer = 'UnrelatedSummary';
    const affected = 'PeriodSummary';
    const tool = conversationToolIds.summaries;
    const restoreConsent = installConsentFingerprint();
    const appState = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await withSavedReports(
        async f => {
          await saveNamedSummary(f, peer, f.personal);
          await saveNamedSummary(f, affected, f.saved.sources[0]!);
        },
        async f => {
          ownLookupDatabase(f.database, f.repository);
          const snapshot = async () =>
            (
              await f.database.execute(
                'SELECT id, result_json FROM symptom_summary_runs WHERE id IN (?, ?) ORDER BY id',
                [peer, affected],
              )
            ).rows;
          const original = await snapshot();
          const displayed = await f.records(affected);
          const create = summaryDiscovery.createSummaryArtifactDiscovery;
          const readOrder: string[] = [];
          const spy = jest
            .spyOn(summaryDiscovery, 'createSummaryArtifactDiscovery')
            .mockImplementation(input => {
              const discovery = create(input);
              const read = discovery.readForModel;
              discovery.readForModel = async (id, signal) => {
                readOrder.push(id);
                const detail = await read(id, signal);
                // Admit a measurement after the peer is read, before the period summary.
                if (id === peer && detail && readOrder.length === 1) {
                  await f.repository.put('health_observation', {
                    ...healthObservation(
                      'late-in-period',
                      'heart_rate',
                      '2026-10-02T10:25:00Z',
                    ),
                    ingestedAt: '2026-10-08T12:00:00Z',
                  });
                  readOrder.push('measurement saved');
                }
                return detail;
              };
              return discovery;
            });
          try {
            const expectPeer = (items: readonly { content: string }[]) => {
              expect(items).toHaveLength(1);
              expect(items[0]?.content).toContain('"kind":"personal_record"');
            };
            if (reader === 'voice') {
              const call = await openLookupCall();
              try {
                const response = await call.ask(tool, { query: sharedWord });
                expectPeer(response.items);
                expect(response.complete).toBe(false);
              } finally {
                call.close();
              }
            } else {
              const lookup = await conversationLookup(reader, tool);
              const response = await lookup.search(sharedWord);
              expectPeer(response.items);
              expect(response.coverage[0]?.truncated).toBe(true);
            }
            expect(readOrder).toEqual([peer, 'measurement saved', affected]);
            expect(await snapshot()).toEqual(original);
            expect(displayed).toContain(affected);
            expect(await f.records(affected)).toEqual(displayed);
          } finally {
            spy.mockRestore();
          }
        },
      );
    } finally {
      AppState.currentState = appState;
      restoreConsent();
    }
  },
);
