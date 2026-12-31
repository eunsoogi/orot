import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { endedApp } from '../testSupport/endedApp';
import {
  continueButton,
  endedAppScreen,
  noContinueButton,
  places,
  viewQuestion,
} from '../testSupport/endedAppScreen';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { pairRows } from '../../../../test-support/pairRows';

type App = Awaited<ReturnType<typeof endedApp>>;
type Launched = Awaited<ReturnType<App['launch']>>;
afterEach(() => jest.restoreAllMocks());

/** Asks a question whose answer reads one view, so the model gets two requests. */
const ask = (app: Launched) => {
  app
    .askView({ tool: 'local-personal-records', view: 'health_overview' })
    .catch(() => {});
};
const stopped = (f: App) =>
  waitFor(async () =>
    expect((await f.lastRequest()).status).toBe('interrupted'),
  );
const leaveWithWarning = (f: App) => {
  f.runAt('read', async () => {
    f.leave();
    f.warn();
  });
};

/** How the app ends, the state it leaves after the next start, and whether the
 * point to continue from is complete. No case is stopped by the person. */
const ends: readonly [
  string,
  (f: App, app: Launched) => Promise<void>,
  string,
  boolean,
][] = [
  [
    'left; iOS warns, the work pauses, then iOS or the person ends the app',
    async (f, app) => {
      leaveWithWarning(f);
      ask(app);
      await stopped(f);
      f.end();
    },
    'background-paused',
    true,
  ],
  [
    'left; the app ends after the point is saved and before the stop is stored',
    async (f, app) => {
      leaveWithWarning(f);
      f.endBeforeStopIsStored();
      ask(app);
      await f.ended();
    },
    'process-interrupted',
    true,
  ],
  [
    'left; iOS warns and the app ends while the model still works',
    async (f, app) => {
      f.runAt('read', async () => {
        f.leave();
        f.warn();
        await f.end();
      });
      ask(app);
      await f.ended();
    },
    'process-interrupted',
    false,
  ],
  [
    'swiped away while the model works, without any pause',
    async (f, app) => {
      f.runAt('read', () => f.end());
      ask(app);
      await f.ended();
    },
    'process-interrupted',
    false,
  ],
  [
    'swiped away between two model requests, without any pause',
    async (f, app) => {
      f.runAt('next request', () => f.end());
      ask(app);
      await f.ended();
    },
    'process-interrupted',
    false,
  ],
  [
    'left; iOS takes its time back while the model works, then the app ends',
    async (f, app) => {
      f.runAt('read', async () => {
        f.leave();
        f.expire();
      });
      ask(app);
      await stopped(f);
      f.end();
    },
    'expired',
    false,
  ],
  [
    'paused, continued in the same app, then swiped away while the model works',
    async (f, app) => {
      leaveWithWarning(f);
      ask(app);
      await stopped(f);
      await waitFor(() => expect(app.session().continueWorkflow).toBeDefined());
      f.comeBack();
      f.runAt('model answers', () => f.end());
      app.session().continueWorkflow!();
      await f.ended();
    },
    'process-interrupted',
    false,
  ],
];

const cases = [
  ...pairRows(
    places.flatMap(place => ends.map(end => [place, end] as const)),
    fileTurnModels,
  ),
  // This end of the app on the on-device model, which the pairs leave out.
  ...ends
    .filter(([name]) => name.startsWith('swiped away between two model'))
    .map(end => [['current', end], 'on-device'] as const),
].map(
  ([[place, [name, ...rest]], kind]) => [name, place, kind, ...rest] as const,
);
test.each(cases)(
  '%s, in the %s conversation: %s',
  async (_name, place, kind, run, reason, complete) => {
    const f = await endedApp(kind);
    try {
      await run(f, await f.launch());
      const { app } = await f.restart(
        place === 'earlier' ? f.selectAnotherModelAndBack : undefined,
      );
      expect(await f.lastRequest()).toMatchObject({
        status: 'interrupted',
        reason,
      });
      const view = await endedAppScreen(app);
      await screen.findByText(viewQuestion);
      if (complete) {
        await waitFor(() => expect(continueButton()).not.toBeNull());
        // A start sends nothing.
        expect(app.requests).toEqual([]);
        await fireEvent.press(continueButton()!);
        await screen.findByText(new RegExp(viewAnswer));
        expect((await f.lastRequest()).status).toBe('completed');
      } else {
        await noContinueButton(app, f);
        expect(app.requests).toEqual([]);
      }
      await waitFor(() => expect(continueButton()).toBeNull());
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);
