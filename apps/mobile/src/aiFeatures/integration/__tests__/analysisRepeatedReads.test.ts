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
  '%s settles an exhausted scope without rereading it: %s',
  async (route, name, run, repeat, finished) => {
    // The model keeps asking even after the selected scope is exhausted.
    // Distinct query scopes are not exhausted by an earlier unchanged receipt.
    const sameScope = name === 'the same empty search';
    const physicalReads = sameScope ? 2 : 4;
    const queryOrdinal = (ordinal: number) =>
      sameScope ? 1 : Math.min(ordinal, physicalReads);
    const { status, reads, calls } = await run(
      100,
      repeatedEvidence(repeat),
      queryOrdinal,
    );
    expect(status).toBe(unfinished[`${route} ${name}`] ?? finished);
    expect(reads).toBe(physicalReads);
    expect(calls).toBeGreaterThan(physicalReads);
    expect(calls).toBeLessThanOrEqual(2 * (physicalReads + 1) + 1);
  },
);
