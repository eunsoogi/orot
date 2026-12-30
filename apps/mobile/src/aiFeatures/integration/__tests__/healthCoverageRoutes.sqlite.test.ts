import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { readCoverageMaterial } from '../../../healthEvidence/healthContext/testSupport/coverageMaterial';
import {
  coverageWindow,
  seedCoverageRecords,
} from '../../../healthEvidence/healthContext/testSupport/coverageRecords';
import {
  askAboutHealth,
  healthQuestions,
} from '../testSupport/healthQuestionRun';
import { reportRoutes } from '../testSupport/reportRoutes';
import { pairRows } from '../../../../test-support/pairRows';

connectResponsesAccount();
beforeEach(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
});
afterEach(() => jest.restoreAllMocks());

const kinds = Object.keys(healthQuestions) as (keyof typeof healthQuestions)[];

test.each(pairRows(kinds, reportRoutes))(
  '%s gives %s the named days of every kind',
  (kind, route) =>
    withMigratedDatabase(async ({ database }) => {
      await seedCoverageRecords(database, 'short');
      const { outcome, bodies } = await askAboutHealth(
        database,
        route,
        kind,
        coverageWindow('short'),
      );
      expect(outcome).toMatchObject({ status: 'answer' });
      const { topics } = await readCoverageMaterial('short');
      // Each adapter escapes the material in its own way.
      const sent = bodies.at(-1)!.replaceAll('\\', '');
      for (const row of [
        topics.measurements.quantities[0]!,
        topics.activity.quantities[0]!,
        topics.sleep.sleep,
        topics.symptoms.symptoms,
      ])
        expect(sent).toContain(
          `"recordCoverage":${JSON.stringify(row.recordCoverage)}`,
        );
    }),
);
