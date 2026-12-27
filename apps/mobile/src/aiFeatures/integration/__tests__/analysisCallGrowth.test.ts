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
  '%s keeps its report and stops reading when a read adds nothing',
  async (_, run, finished) => {
    // This model would ask 100 times. An unchanged read closes the reads.
    const { status, reads, calls } = await run(100, growing);
    expect(status).toBe(finished);
    expect(reads).toBeGreaterThan(DISTINCT);
    expect(reads).toBeLessThanOrEqual(DISTINCT + 2);
    expect(calls).toBeLessThanOrEqual(2 * reads + 1);
  },
);
