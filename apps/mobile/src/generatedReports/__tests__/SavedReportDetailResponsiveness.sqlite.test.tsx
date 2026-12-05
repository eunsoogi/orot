import { holdMockHealthSummaryProtection as nativeProtection } from '../testSupport/standaloneHealthSummaryFixture';
import { measureDetailResponsiveness } from '../testSupport/detailResponsivenessBench';

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(...values: unknown[]): void };

jest.mock('../readers', () => ({
  ...jest.requireActual('../readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

beforeEach(() => {
  nativeProtection();
});

// Same synthetic detail workload with and without Conversation tool events.
// Set OROT_DB_CONTENTION_REPORT=1 to print the measured numbers.
test.each([false, true])(
  'the saved report detail opens and stays visible (tool events: %s)',
  async tools => {
    const result = await measureDetailResponsiveness({
      tools,
      opens: 6,
      toolEvents: 10,
    });
    if (process.env.OROT_DB_CONTENTION_REPORT)
      console.log(JSON.stringify({ detail: result }));
    expect(result.openFailures).toBe(0);
    expect(result.hiddenAfterToolEvent).toBe(0);
    expect(result.lagSamples).toBeGreaterThan(0);
  },
  30_000,
);
