import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  mountPossibilityReportScreen,
  possibilityModels,
} from '../testSupport/possibilityReportScreen';

jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();
afterEach(() => jest.restoreAllMocks());

const cases = possibilityModels.flatMap(model =>
  (['shortcut', 'button'] as const).flatMap(entry =>
    (['health', 'memory', 'literature'] as const)
      // The app offers ChatGPT its own web search here, not publications.
      .filter(form => form !== 'literature' || model !== 'chatgpt')
      .map(form => [model, entry, form] as const),
  ),
);

test.each(cases)(
  '%s: a complete answer to the %s that cites %s is on the screen at once and after a restart',
  async (model, entry, form) => {
    const feature = await mountPossibilityReportScreen(model);
    try {
      const text = await feature.ask(entry, form);
      expect(feature.drawn()).toBe('card');
      expect(feature.session().error).toBe('');
      await feature.expectShown(text);
      await feature.reopen();
      await feature.expectShown(text);
    } finally {
      await feature.close();
    }
  },
);
