import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import {
  dailyReportOverviewTakeaway,
  dailyReportPresentation,
} from '../conversationDailyReportText';
import {
  calendarFixture,
  calendarReportService,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { measurement } from '../testSupport/dailyReportSalienceFixtures';

const days = [
  '2035-01-01',
  '2034-12-28',
  '2034-12-29',
  '2034-12-30',
  '2034-12-31',
];

test.each([
  'one quiet metric',
  'already shown change',
  'insufficient',
  'two metrics',
  'two source groups',
  'recorded workout',
  'measured step interval',
  'urgent',
] as const)(
  'only the useful, nonduplicate canonical personal baseline is promoted: %s',
  async context => {
    const calendar = calendarFixture();
    calendar.revoke();
    await withMigratedDatabase(async sqlite => {
      const records = createRecordRepository(sqlite.database);
      const quiet = context === 'one quiet metric';
      const today =
        context === 'already shown change'
          ? 132
          : context === 'urgent'
            ? 190
            : 122;
      const history =
        context === 'insufficient' ? [118, 125] : [118, 125, 120, 128];
      for (const [day, amount] of [today, ...history].entries()) {
        await records.put(
          'health_observation',
          measurement(
            'baseline-sys-' + day,
            days[day]! + 'T01:00:00Z',
            'blood_pressure_systolic',
            amount,
            'mmHg',
          ),
        );
      }
      if (context === 'two source groups') {
        for (const [day, amount] of [122, 118, 125, 120, 128].entries()) {
          const other = measurement(
            'baseline-other-' + day,
            days[day]! + 'T02:00:00Z',
            'blood_pressure_systolic',
            amount,
            'mmHg',
          );
          await records.put('health_observation', {
            ...other,
            provenance: {
              origin: 'device_recorded',
              sourceRecordIds: [],
              source: {
                system: 'synthetic-other',
                sourceIdentifier: 'other-device',
              },
            },
          });
        }
      }
      if (context === 'two metrics') {
        for (const [day, amount] of [77, 75, 80, 76, 81].entries()) {
          await records.put(
            'health_observation',
            measurement(
              'baseline-dia-' + day,
              days[day]! + 'T01:00:00Z',
              'blood_pressure_diastolic',
              amount,
              'mmHg',
            ),
          );
        }
      }
      if (context === 'recorded workout') {
        const workout = measurement(
          'recorded-workout',
          '2035-01-01T06:00:00Z',
          'workout_duration',
          30,
          'min',
          '2035-01-01T06:30:00Z',
        );
        await records.put('health_observation', {
          ...workout,
          workout: { activityType: 37, activityName: 'synthetic workout' },
        });
      }
      if (context === 'measured step interval') {
        const steps = measurement(
          'exact-step-packet',
          '2035-01-01T07:00:00Z',
          'step_count',
          360,
          'count',
          '2035-01-01T07:10:00Z',
        );
        await records.put('health_observation', {
          ...steps,
          provenance: {
            origin: 'imported',
            sourceRecordIds: [],
            source: {
              system: 'healthkit',
              sourceIdentifier: 'synthetic-source',
            },
          },
        });
      }
      const { run } = calendarReportService(sqlite.database, calendar);
      const completed = await run(calendarTestRequest());
      if (completed.status !== 'completed')
        throw Error(
          completed.status === 'failed' ? completed.code : completed.status,
        );
      const saved = await createDailyReportStorage(
        sqlite.database,
        calendar.read,
      ).lookup(completed.context.identity);
      if (saved.status !== 'saved') throw Error(saved.status);
      const canonical = saved.report.supportedContext.filter(
        claim =>
          claim.section === 'history' &&
          claim.sourceReferences.some(ref => ref.recordId === 'baseline-sys-0'),
      );
      expect(canonical).toHaveLength(context === 'insufficient' ? 0 : 1);
      const display = dailyReportPresentation(saved);
      expect(saved.report.supportedContext).toEqual(
        completed.report.supportedContext,
      );
      if (context === 'two source groups') {
        const historyFacts = saved.report.supportedContext.filter(
          item => item.section === 'history',
        );
        expect(historyFacts).toHaveLength(2);
        expect(historyFacts.every(item => item.focus === undefined)).toBe(true);
      }
      const text = display.sections.map(section => section.content).join('\n');
      const claim = canonical[0];
      if (
        context === 'recorded workout' ||
        context === 'measured step interval'
      ) {
        const expectedId =
          context === 'recorded workout'
            ? 'recorded-workout'
            : 'exact-step-packet';
        const activity = saved.report.supportedContext.find(
          item =>
            item.focus === 'observation' &&
            item.sourceReferences.some(ref => ref.recordId === expectedId),
        );
        expect(activity).toBeDefined();
        expect(activity?.sourceReferences).toEqual([
          { source: 'health_observation', recordId: expectedId },
        ]);
        expect(text.split(activity!.text)).toHaveLength(2);
        expect(
          saved.report.supportedContext.filter(
            item => item.focus === 'similar',
          ),
        ).toEqual([]);
      }
      if (quiet) {
        if (!claim) throw new Error('Missing canonical baseline record');
        const promoted = saved.report.supportedContext.find(
          item => item.focus === 'takeaway',
        );
        expect(claim.focus).toBeUndefined();
        expect(claim.text).toContain('122.5 mmHg');
        expect(promoted?.text).toContain('122 mmHg');
        expect(promoted?.text).toContain('118~128 mmHg');
        expect(promoted?.text).toContain('같은 출처의 과거 관측 4일');
        expect(promoted?.text).not.toMatch(/정상|건강해요/);
        expect(promoted?.sourceReferences).toEqual(claim.sourceReferences);
        expect(claim.sourceReferences).toEqual(
          [0, 4, 3, 2, 1].map(i => ({
            source: 'health_observation',
            recordId: 'baseline-sys-' + i,
          })),
        );
        expect(
          saved.context.sourceSnapshot?.records
            .filter(ref => ref.contextRole === 'personal_baseline')
            .map(ref => ref.recordId)
            .sort(),
        ).toEqual([1, 2, 3, 4].map(i => 'baseline-sys-' + i));
        expect(text.split(promoted!.text)).toHaveLength(2);
        expect(text).not.toContain(claim.text);
        expect(dailyReportOverviewTakeaway(saved, display)).toContain(
          promoted!.text,
        );
        expect(
          saved.report.supportedContext.some(item => item.focus === 'similar'),
        ).toBe(false);
      } else if (claim) {
        expect(claim.focus).toBeUndefined();
        expect(text).not.toContain(claim.text);
      }
      if (context === 'already shown change')
        expect(display.sections[0]?.content).toContain('132 mmHg');
      if (context === 'urgent')
        expect(display.sections[0]?.content).toContain(
          '우선 확인할 혈압 기록이 있어요.',
        );
    });
  },
);
