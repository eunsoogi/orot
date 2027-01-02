import { analysisRoutes } from '../testSupport/analysisRouteRuns';
import {
  growingEvidence,
  type SyntheticReads,
} from '../testSupport/growingEvidenceTool';

jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

/** The former quotas were at most eight model and four tool calls. */
const DISTINCT = 12;
const growing: SyntheticReads = options => growingEvidence(DISTINCT, options);

test.each(analysisRoutes)(
  '%s finishes after more reads than the former quotas',
  async (_, run, finished) => {
    const { status, reads, calls } = await run(DISTINCT, growing);
    expect({ status, reads }).toEqual({ status: finished, reads: DISTINCT });
    expect(calls).toBeGreaterThan(DISTINCT);
  },
);

test.each(analysisRoutes)(
  '%s keeps its report when the model repeats a checked unchanged scope',
  async (name, run, finished) => {
    // The model still asks up to 100 times. Once the exact scope is checked
    // unchanged, its next identical request reuses that receipt.
    const { status, reads, calls } = await run(100, growing, ordinal =>
      Math.min(ordinal, DISTINCT + 1),
    );
    // Visit filters a known record to an empty receipt. That first empty
    // observation is new; the following physical check is unchanged.
    const checkedReads = DISTINCT + (name === 'Visit Questions' ? 2 : 1);
    expect({ status, reads }).toEqual({
      status: finished,
      reads: checkedReads,
    });
    if (name === 'Visit Questions') expect(calls).toBe(checkedReads + 2);
    // A staged route can select each actual read and the cached continuation
    // separately, then make one final writer request.
    expect(calls).toBeLessThanOrEqual(2 * (reads + 1) + 1);
  },
);

test.each(analysisRoutes)(
  '%s can check another distinct scope after an unchanged read',
  async (_, run, finished) => {
    const wanted = DISTINCT + 2;
    const { status, reads, calls } = await run(wanted, growing);
    expect({ status, reads }).toEqual({ status: finished, reads: wanted });
    expect(calls).toBeLessThanOrEqual(2 * reads + 1);
  },
);
