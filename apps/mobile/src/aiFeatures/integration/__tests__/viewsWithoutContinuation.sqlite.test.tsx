import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { fireEvent, waitFor } from '@testing-library/react-native';
import { endedApp } from '../testSupport/endedApp';
import {
  askedAfterRead,
  continueButton,
  endedAppScreen,
  noContinueButton,
  restartedScreen,
} from '../testSupport/endedAppScreen';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import {
  earlierResultViews,
  recordViews,
} from '../testSupport/viewAnswerRecords';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

/** Two views leave a point, which goes on with what the model read. */
const continued = (view: string) =>
  ['overview_heart_rate', 'workout_heart_rate'].includes(view);
const views = [
  ...recordViews.filter(({ view }) => !continued(view)),
  ...Object.entries(earlierResultViews).map(([view, { tool }]) => ({
    view,
    tool,
  })),
];
test.each(
  pairRows(views, fileTurnModels).map(
    ([{ view, tool }, kind]) => [view, kind, tool] as const,
  ),
)(
  'a question that read %s shows no button in either conversation: %s',
  async (view, kind, tool) => {
    const earlierResults = Object.hasOwn(earlierResultViews, view);
    const f = await endedApp(kind, { earlierResults });
    try {
      const first = await restartedScreen(f, askedAfterRead(view, tool));
      expect(first.reason).toBe('background-paused');
      expect(await f.usablePoints()).toEqual([]);
      await noContinueButton(first.app, f);
      expect(first.app.requests).toEqual([]);
      await first.view.unmount();
      const { app } = await f.restart(f.selectAnotherModelAndBack);
      const later = await endedAppScreen(app);
      await noContinueButton(app, f);
      expect(app.requests).toEqual([]);
      await later.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(
  recordViews
    .filter(({ view }) => continued(view))
    .flatMap(({ view, tool }) =>
      fileTurnModels.map(kind => [view, kind, tool] as const),
    ),
)(
  'a question that read %s goes on after a restart: %s',
  async (view, kind, tool) => {
    const f = await endedApp(kind);
    try {
      const { app, identity, ...first } = await restartedScreen(
        f,
        askedAfterRead(view, tool),
      );
      expect(await f.usablePoints()).toHaveLength(1);
      await waitFor(() => expect(continueButton()).not.toBeNull());
      await fireEvent.press(continueButton()!);
      await waitFor(async () =>
        expect(await app.storage.read(identity.requestId)).toMatchObject({
          answer: expect.stringContaining(viewAnswer),
        }),
      );
      expect(app.requests).toHaveLength(1);
      await first.view.unmount();
    } finally {
      await f.close();
    }
  },
);
