import { insertMeal, readMealPeriod } from '@orot/storage';
import type { DailyReportSourceRecord } from '@orot/domain';
import { mealModelFact } from '../../../healthEvidence/mealRecordEvidence';
import { dailyMealRevision } from '../dailyReportMealNutrition';
import { inspectDailySupplementRow } from '../dailyReportSupplementReaders';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  openPhotoAnalysis,
  period,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import type { DailyReportSupplement } from '../dailyReportSupplement';
import { runDailyReportWithSupplement } from '../dailyReportSupplementRun';

test('only nutrition known at the fixed Daily cutoff contributes and real ingestion is retained', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('meal');
    const base = Date.parse(period.fromInclusive);
    const at = (h: number) => new Date(base + h * 60 * 60 * 1000).toISOString();
    const cutoff = at(12);
    async function insert(
      id: string,
      n: string,
      occurred: number,
      created: number,
      updated: number,
    ) {
      const images = [photo(id, 0, hash(n), { capturedAt: at(occurred) })];
      await insertMeal(
        f.archive,
        {
          ...mealWith(id, images),
          createdAt: at(created),
          updatedAt: at(updated),
          menuItems: [food()],
        },
        images,
      );
    }
    await insert('timely', 'a', 1, 2, 3);
    await insert('new-after-cutoff', 'b', 4, 15, 15);
    await insert('edited-after-cutoff', 'c', 5, 6, 15);
    const result = await runDailyReportWithSupplement({
      selected: f.selected,
      day: {
        identity: { timeZone: period.timeZone },
        interval: {
          fromInclusive: period.fromInclusive,
          toExclusive: period.toExclusive,
        },
        generationCutoff: cutoff,
        effectiveCutoff: cutoff,
      },
      includesSystemCalendar: false,
      signal: f.photo.controller.signal,
      run: async (value: DailyReportSupplement | undefined) => value,
    });
    const admitted = result?.records
      .filter(row => row.source === 'meal')
      .map(row => ({
        recordId: row.recordId,
        occurred: row.occurrence.startInclusive,
        ingestedAt: row.ingestedAt,
      }));
    expect(admitted).toEqual([
      { recordId: 'timely', occurred: at(1), ingestedAt: at(2) },
    ]);
    expect(result?.mealNutrition?.text).toContain('열량 300 kcal');
    expect(result?.mealNutrition?.text).not.toContain('900');
    const record = result?.records.find(
      (row): row is DailyReportSourceRecord & { source: 'meal' } =>
        row.source === 'meal',
    );
    if (!record) throw new Error('Expected exact meal source');
    expect(record.revision).toMatch(/^meal-nutrition-v2:/);
    const ctrl = f.photo.controller.signal;
    const text = '식단 기록';
    await expect(
      inspectDailySupplementRow({ record, text }, ctrl),
    ).resolves.toMatchObject({ status: 'available' });
    const full = await readMealPeriod(f.archive, period, true);
    expect(full.records.map(item => item.id)).toEqual([
      'timely',
      'new-after-cutoff',
      'edited-after-cutoff',
    ]);
    const original = full.records[0]!;
    const legacy = {
      ...record,
      revision: dailyMealRevision(
        mealModelFact(original),
        original.occurredAt,
        original.nutrition,
      ),
    };
    const namesOnly = {
      ...record,
      revision: dailyMealRevision(mealModelFact(original), original.occurredAt),
    };
    await expect(
      inspectDailySupplementRow({ record: legacy, text }, ctrl),
    ).resolves.toMatchObject({ status: 'available' });
    await expect(
      inspectDailySupplementRow({ record: namesOnly, text }, ctrl),
    ).resolves.toMatchObject({ status: 'available' });

    // A storage read failure must report unavailable (not missing) and recover afterward.
    const secure =
      require('../../../storage/secureDatabase') as typeof import('../../../storage/secureDatabase');
    jest
      .mocked(secure.openLocalAgentMemoryDatabase)
      .mockRejectedValueOnce(new Error('SQLITE_BUSY'));
    await expect(
      inspectDailySupplementRow({ record, text }, ctrl),
    ).resolves.toEqual({ status: 'unavailable' });
    await expect(
      inspectDailySupplementRow({ record, text }, ctrl),
    ).resolves.toMatchObject({ status: 'available' });

    // Revision time alone changes the proof of the point-in-time local total.
    // The person still opens the meal, and a new report is still refused.
    await f.archive.execute(
      "UPDATE meal_entries SET payload_json=json_set(payload_json,'$.updatedAt',?) WHERE id='timely'",
      [at(15)],
    );
    await expect(
      inspectDailySupplementRow({ record, text }, ctrl),
    ).resolves.toMatchObject({ status: 'available' });
    await expect(result?.reprove()).resolves.toBe(false);
    await expect(
      inspectDailySupplementRow({ record: namesOnly, text }, ctrl),
    ).resolves.toMatchObject({ status: 'available' });
  } finally {
    f.close();
  }
});
