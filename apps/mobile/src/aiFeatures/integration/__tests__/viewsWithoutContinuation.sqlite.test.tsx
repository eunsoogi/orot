import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { endedApp } from '../testSupport/endedApp';
import {
  askedAfterRead,
  endedAppScreen,
  noContinueButton,
  restartedScreen,
} from '../testSupport/endedAppScreen';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import {
  earlierResultViews,
  recordViews,
} from '../testSupport/viewAnswerRecords';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

/** Views that leave no point, and two whose point a tap would refuse. */
const views = [
  ...recordViews,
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
      // These two leave a point, but a tap would refuse it.
      expect(await f.usablePoints()).toHaveLength(
        ['overview_heart_rate', 'workout_heart_rate'].includes(view) ? 1 : 0,
      );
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
