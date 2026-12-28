import { analysisRoutes } from '../testSupport/analysisRouteRuns';
import {
  repeatedEvidence,
  repeatedReads,
} from '../testSupport/repeatedEvidenceTool';

jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

/** A Disease answer needs checked evidence without a gap, so it says that it
 * could not finish instead of keeping the report. */
const unfinished: Record<string, string> = {
  'Disease Possibility another refused period each time': 'insufficient',
  'Disease Possibility a failed read each time': 'insufficient',
};

const cases = analysisRoutes.flatMap(([route, run, finished]) =>
  Object.entries(repeatedReads).map(
    ([name, repeat]) => [route, name, run, repeat, finished] as const,
  ),
);

test.each(cases)(
  '%s stops reading after %s',
  async (route, name, run, repeat, finished) => {
    // This model would ask 100 times. Only the shared progress rule ends it.
    const { status, reads, calls } = await run(100, repeatedEvidence(repeat));
    expect(status).toBe(unfinished[`${route} ${name}`] ?? finished);
    expect(reads).toBeLessThanOrEqual(2);
    expect(calls).toBeLessThanOrEqual(2 * reads + 1);
  },
);
