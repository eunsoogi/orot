import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');
type Trace = typeof import('../coldOverviewTrace');

/** The trace belongs to one process, so each case loads its own copy. */
function freshTrace(module: Record<string, unknown>) {
  const report = jest.fn();
  setDiagnostics({ report, ...module });
  let trace!: Trace;
  jest.isolateModules(() => {
    trace = jest.requireActual<Trace>('../coldOverviewTrace');
  });
  const receipts = () =>
    report.mock.calls.map(([feature, lane, body]) => {
      const receipt = JSON.parse(body as string);
      expect([feature, lane]).toEqual(['cold_overview', receipt.lane]);
      return receipt as { stage: string; outcome: string; elapsedMs: number };
    });
  return { trace, receipts };
}
afterEach(() => jest.restoreAllMocks());
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

test('a start is recorded without any setting and counts from the first JavaScript line', async () => {
  // Jest's clock has whole milliseconds, so a fast machine could measure none.
  let now = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => (now += 5));
  let show!: () => void;
  const { trace, receipts } = freshTrace({
    awaitFirstDisplay: () => new Promise<void>(resolve => (show = resolve)),
  });
  trace.markColdOverview('entry', 'owner', 'started');
  await trace.observeColdOverview('nextVisit', 'read', async () => 'synthetic');
  trace.finishColdOverview('completed');
  await flush();
  // React removed the splash, but its frame is not on the screen yet.
  expect(receipts().map(({ stage }) => stage)).toEqual([
    'owner',
    'read',
    'read',
    'reveal',
  ]);
  show();
  await flush();
  const all = receipts();
  expect(all.at(-1)).toMatchObject({ stage: 'answer', outcome: 'ready' });
  // The first mark is later than the first line, so its time is not zero.
  expect(all[0]!.elapsedMs).toBeGreaterThan(0);
  expect(JSON.stringify(all)).not.toContain('synthetic');
});

test('the ceiling is recorded once and the later reveal does not ask again', async () => {
  const awaitFirstDisplay = jest.fn(async () => undefined);
  const { trace, receipts } = freshTrace({ awaitFirstDisplay });
  trace.expireColdOverviewSplash();
  await flush();
  trace.finishColdOverview('completed');
  trace.expireColdOverviewSplash();
  await flush();
  expect(receipts().map(({ outcome }) => outcome)).toEqual([
    'expired',
    'ready',
    'completed',
  ]);
  expect(awaitFirstDisplay).toHaveBeenCalledTimes(1);
});

test('another first screen and a failed or missing native part change nothing', async () => {
  const awaitFirstDisplay = jest.fn(async () => {
    throw new Error('synthetic');
  });
  const link = freshTrace({ awaitFirstDisplay });
  link.trace.finishColdOverview('bypassed');
  await flush();
  expect(awaitFirstDisplay).not.toHaveBeenCalled();
  expect(link.receipts().map(({ outcome }) => outcome)).toEqual(['bypassed']);

  const failed = freshTrace({ awaitFirstDisplay });
  failed.trace.finishColdOverview('completed');
  await flush();
  expect(failed.receipts().map(({ stage }) => stage)).toEqual(['reveal']);

  const missing = freshTrace({});
  missing.trace.finishColdOverview('completed');
  await flush();
  expect(missing.receipts()).toEqual([]);
});
