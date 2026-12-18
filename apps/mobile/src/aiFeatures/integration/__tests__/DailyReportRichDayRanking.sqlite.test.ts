import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { DoseEventSchema, SymptomEntrySchema } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { t } from '../../../i18n';
import { dailyReportMainClaims } from '../dailyReportFocus';
import { dailyReportPresentation } from '../conversationDailyReportText';
import {
  calendarFixture,
  calendarReportService,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { measurement } from '../testSupport/dailyReportSalienceFixtures';

const ref = (recordId: string) => ({ source: 'health_observation', recordId });
const symptomRef = { source: 'symptom_entry', recordId: 'active-nausea' };
const doseRef = { source: 'dose_event', recordId: 'missed-dose' };

test.each(['saturated', 'spare comparison slot'] as const)(
  'ranks distinct same-day findings and keeps independently cited changes on reopen (%s)',
  async mode => {
    const saturated = mode === 'saturated';
    const calendar = calendarFixture();
    calendar.revoke();
    await withReopenableDatabase(async connection => {
      const repository = createRecordRepository(connection.database);
      // Two separately identified body-mass series with distinct observations
      // are valid in detail, but publishing both must not crowd out other domains.
      for (const [device, hours, concept, unit, amounts] of [
        ['scale-a', '07', 'body_mass', 'kg', [66, 63, 62, 63]],
        ['scale-b', '08', 'weight', 'kg', [65, 62, 61, 62]],
        [
          'pressure-a',
          '06',
          'blood_pressure_systolic',
          'mmHg',
          [129, 114, 112, 113],
        ],
      ] as const) {
        for (const [index, amount] of amounts.entries()) {
          const day = ['2035-01-01', '2034-12-31', '2034-12-30', '2034-12-29'][
            index
          ]!;
          await repository.put('health_observation', {
            ...measurement(
              `${device}-${index}`,
              `${day}T${hours}:00:00Z`,
              concept,
              amount,
              unit,
            ),
            provenance: {
              origin: 'device_recorded',
              sourceRecordIds: [],
              source: { system: 'fixture', sourceIdentifier: device },
            },
          });
        }
      }
      const at = '2035-01-01T10:00:00Z';
      const provenance = {
        origin: 'user_reported',
        sourceRecordIds: [],
      } as const;
      if (saturated)
        await repository.put(
          'symptom_entry',
          SymptomEntrySchema.parse({
            id: symptomRef.recordId,
            description: 'Synthetic nausea',
            status: 'active',
            effectiveAt: at,
            recordedAt: at,
            ingestedAt: at,
            provenance,
            reviewState: { status: 'unreviewed' },
          }),
        );
      await repository.put(
        'dose_event',
        DoseEventSchema.parse({
          id: doseRef.recordId,
          eventKind: 'observed',
          medicationDefinitionId: 'test-medication',
          observationStatus: 'skipped',
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          provenance,
          reviewState: { status: 'unreviewed' },
        }),
      );
      const { run, generate } = calendarReportService(
        connection.database,
        calendar,
      );
      const complete = await run(calendarTestRequest());
      if (complete.status !== 'completed')
        throw Error(JSON.stringify(complete));
      connection.reopen();
      const saved = await createDailyReportStorage(
        connection.database,
        calendar.read,
      ).lookup(complete.context.identity);
      if (saved.status !== 'saved') throw Error(saved.status);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(saved.runId).toBe(complete.runId);
      expect(saved.report).toEqual(complete.report);
      const details = saved.report.supportedContext;
      if (saturated)
        expect(
          details.find(item => item.text.includes('Synthetic nausea'))
            ?.sourceReferences,
        ).toEqual([symptomRef]);
      expect(
        details
          .filter(item => item.section === 'history')
          .map(
            item =>
              item.sourceReferences.find(source =>
                source.recordId.endsWith('-0'),
              )?.recordId,
          )
          .sort(),
      ).toEqual(['pressure-a-0', 'scale-a-0', 'scale-b-0']);

      const project = (report: typeof saved.report) => {
        const primary = dailyReportMainClaims(report.supportedContext, true);
        const sections = dailyReportPresentation({ ...saved, report }).sections;
        return {
          lead: primary[0]?.sourceReferences,
          changes: primary
            .filter(item => item.focus === 'change')
            .map(item => item.sourceReferences),
          followUps: primary
            .filter(item => item.focus === 'follow_up')
            .flatMap(item => item.sourceReferences),
          text: sections.find(
            section => section.title === t('dailyReport.focus.change'),
          )?.content,
        };
      };
      const first = project(complete.report);
      const cold = project(saved.report);
      expect(cold).toEqual(first);
      expect(first.lead).toEqual([doseRef]);
      expect(first.changes).toEqual([
        ...(saturated ? [[symptomRef]] : []),
        [0, 1, 2, 3].map(i => ref('scale-b-' + i)),
        [0, 1, 2, 3].map(i => ref('pressure-a-' + i)),
        ...(saturated ? [] : [[0, 1, 2, 3].map(i => ref('scale-a-' + i))]),
      ]);
      if (saturated) {
        expect(first.text).toContain('Synthetic nausea');
        expect(first.followUps).toEqual([symptomRef, doseRef]);
      } else {
        expect(first.text).not.toContain('Synthetic nausea');
        expect(first.followUps).toContainEqual(doseRef);
      }
    });
  },
);
