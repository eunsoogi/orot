import '../../../../test-support/mocks/memoryDatabase';
import { AppState } from 'react-native';
import { captureOverviewAppState } from '../../../routes/overview/testSupport/overviewHeartForegroundFixture';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import {
  cutNextReports,
  sentRequests,
  type CutReply,
} from '../testSupport/cutReply';
import { daily, pattern, possibility } from '../testSupport/externalReportRuns';
import { runExternalVisit } from '../testSupport/externalVisitRun';
import { recapReport } from '../testSupport/reportRecapRun';
import {
  isAppleRoute,
  reportRoutes,
  type ReportRoute,
} from '../testSupport/reportRoutes';
import {
  throughSilence,
  useVirtualTime,
  type SilentPoint,
} from '../testSupport/silentReply';

connectResponsesAccount();
beforeEach(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
  useVirtualTime();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** Each run saves and reopens one report and returns the number of model requests.
 * A run that does not end with a report throws, after it proved that nothing was kept. */
type Run = (route: ReportRoute, silent?: SilentPoint) => Promise<number>;
const reports: readonly [string, Run][] = [
  ['Daily Summary', (route, silent) => daily(route, 'short', silent)],
  [
    'Visit Questions',
    (route, silent) => runExternalVisit(route, 'short', silent),
  ],
  [
    'Disease Possibility',
    (route, silent) => possibility(route, 'short', silent),
  ],
  ['Health Pattern Finder', (route, silent) => pattern(route, 'short', silent)],
  ['Recap of a recording', recapReport],
];
/** Only these providers name the window as the end of a reply. Every other one
 * names its output limit for both. */
const namesWindow = (route: ReportRoute) =>
  isAppleRoute(route) || route === 'anthropic-api';

const cases = reports.flatMap(([kind, run]) =>
  reportRoutes
    // The device recap is plain text from its own bridge, without a sign that it was cut.
    .filter(route => kind !== 'Recap of a recording' || route !== 'on-device')
    .flatMap(route =>
      (['output', 'window'] as const)
        .filter(
          at =>
            at === 'output' ||
            // The recap asks for its reply in one piece, and a full Apple window then
            // looks like a request that was too large.
            (namesWindow(route) &&
              (kind !== 'Recap of a recording' || !isAppleRoute(route))),
        )
        .map(at => ({ kind, run, route, at })),
    ),
);

const attempt = (
  run: Run,
  route: ReportRoute,
  cuts: number,
  at: CutReply['cut'],
  silent?: SilentPoint,
) => {
  jest.clearAllMocks();
  cutNextReports(cuts, at);
  return throughSilence(run(route, silent));
};

test.each(cases)(
  '$kind with $route is asked for once more after a cut at its $at limit',
  async ({ run, route, at }) => {
    const usual = await attempt(run, route, 0, at);
    // Silence before the replies changes nothing: only the size limit repeats a request.
    for (const silent of [undefined, 'first'] as const) {
      expect(await attempt(run, route, 1, at, silent)).toBe(usual + 1);
      const sent = sentRequests();
      const cut = sent.findIndex(request => request.cut);
      expect(sent.filter(request => request.cut)).toHaveLength(1);
      expect(sent[cut + 1]?.body).toBe(sent[cut]?.body);
    }
  },
);

test.each(cases)(
  '$kind with $route fails after a second cut at its $at limit and is never asked for a third time',
  async ({ run, route, at }) => {
    await expect(attempt(run, route, 9, at)).rejects.toThrow(
      /failed|failure|unavailable/u,
    );
    const sent = sentRequests();
    expect(sent.filter(request => request.cut)).toHaveLength(2);
    expect(sent.at(-1)?.body).toBe(sent.at(-2)?.body);
  },
);

// Health Pattern Finder ends its work when the app is left, with its first request too.
test.each(
  cases.filter(
    ({ kind, at }) => at === 'output' && kind !== 'Health Pattern Finder',
  ),
)(
  '$kind with $route finishes its second request while the app is left, locked and opened again',
  async ({ run, route }) => {
    const usual = await attempt(run, route, 0, 'output');
    const phase = AppState.currentState;
    const app = captureOverviewAppState();
    const leave = jest.fn(() => {
      for (const next of ['inactive', 'background', 'active'] as const)
        app.move(next);
    });
    try {
      jest.clearAllMocks();
      cutNextReports(1, 'output', leave);
      expect(await throughSilence(run(route))).toBe(usual + 1);
      expect(leave).toHaveBeenCalledTimes(1);
    } finally {
      app.restore();
      AppState.currentState = phase;
    }
  },
);
