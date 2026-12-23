import { seedOverviewComparisonMembership } from './testSupport/overviewComparisonMembershipFixture';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { observationMembers } from '../../healthEvidence/overviewObservationMembers';
import { projectOverviewMetricSnapshot } from './metricLoader';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import {
  bindOverviewComparisonOwner,
  overviewComparisonSource,
  readOverviewComparisonSource,
} from './overviewComparisonSource';

test('every actual comparison retains only the same admitted contributing rows, with no provider context or extra reads', async () => {
  await withMigratedDatabase(
    async ({ database }) => {
      await ensureHealthContextGeneration(database);
      const { now, expected } =
        await seedOverviewComparisonMembership(database);
      bindOverviewComparisonOwner(database, () => true);
      const chart = await projectOverviewMetricSnapshot(
        database,
        now,
        [
          'bodyMass',
          'heartRate',
          'workouts',
          'sleep',
          'bloodPressure',
          'steps',
        ],
        undefined,
        'overview-display',
      );
      const steps = await projectOverviewDisplaySteps(
        database,
        chart.deferredSteps!,
      );
      if (!steps || steps === 'partial-empty')
        throw Error('Steps did not settle');
      const all = {
        ...chart.metrics,
        steps: { ...steps, sameTimeSteps: undefined },
      };
      const ids = (members: ReturnType<typeof observationMembers>) =>
        members?.map(member => member.id).sort();
      expect(ids(observationMembers(steps.sameTimeSteps))).toEqual(
        expected.sameTime.sort(),
      );
      const sameTime = overviewComparisonSource(steps);
      expect(sameTime?.members.map(member => member.id).sort()).toEqual(
        expected.sameTime,
      );
      for (const key of [
        'bodyMass',
        'heartRate',
        'workouts',
        'sleep',
        'bloodPressure',
        'steps',
      ] as const) {
        const metric = all[key];
        expect(metric?.comparison).toMatchObject({
          previousCoverage: 7,
          recentCoverage: 7,
        });
        expect(ids(observationMembers(metric?.comparison))).toEqual(
          expected[key].sort(),
        );
        const source = metric && overviewComparisonSource(metric);
        expect(source?.members.map(member => member.id).sort()).toEqual(
          expected[key],
        );
        const result = await readOverviewComparisonSource(
          database,
          source!,
          new AbortController().signal,
          () => true,
        );
        expect(result.status).toBe('available');
        if (
          result.status !== 'available' ||
          result.document.sourceKind !== 'personal_record'
        )
          throw Error('Source not available');
        expect(
          result.document.records.map(entry => entry.record.id).sort(),
        ).toEqual(expected[key]);
        expect(JSON.stringify(metric)).not.toContain(expected[key][0]!);
      }
    },
    { file: true },
  );
});
