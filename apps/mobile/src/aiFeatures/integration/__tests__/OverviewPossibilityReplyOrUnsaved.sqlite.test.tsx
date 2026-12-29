import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { waitFor } from '@testing-library/react-native';
import {
  mountPossibilityReportScreen,
  possibilityModels,
  replyNotice,
} from '../testSupport/possibilityReportScreen';

jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();
afterEach(() => jest.restoreAllMocks());

const saveFailed = '답변을 저장하지 못했어요.';

test.each(
  possibilityModels.flatMap(model =>
    (['shortcut', 'button', 'typed'] as const).map(
      entry => [model, entry] as const,
    ),
  ),
)(
  '%s: a partial answer to the %s is a reply and the earlier report stays',
  async (model, entry) => {
    const feature = await mountPossibilityReportScreen(model);
    try {
      const earlier = await feature.ask('shortcut', 'health');
      await feature.expectShown(earlier);
      const partial = await feature.ask(entry, 'partial');
      expect(feature.drawn()).toBe('prose');
      expect(feature.session().error).toBe(replyNotice);
      const expectEarlier = async () => {
        await feature.expectShown(earlier);
        expect(
          feature.widget().queryByText(partial, { exact: false }),
        ).toBeNull();
      };
      await expectEarlier();
      await feature.reread();
      await expectEarlier();
      await feature.reopen();
      await expectEarlier();
      const stored = await feature
        .storage()
        .read((await feature.savedIds())[1]!);
      expect(stored?.possibilityConversationOnly).toBe(true);
    } finally {
      await feature.close();
    }
  },
);

test.each(['shortcut', 'button', 'typed'] as const)(
  'a partial answer to the %s leaves the screen without a report',
  async entry => {
    const feature = await mountPossibilityReportScreen('apple');
    try {
      await feature.ask(entry, 'partial');
      for (const restart of [false, true]) {
        if (restart) await feature.reopen();
        expect(
          await feature
            .widget()
            .findByText(/아직 저장된 질병 가능성 보고서가 없어요/),
        ).toBeVisible();
      }
    } finally {
      await feature.close();
    }
  },
);

test.each(
  possibilityModels.flatMap(model =>
    (['shortcut', 'button'] as const).map(entry => [model, entry] as const),
  ),
)(
  '%s: a report from the %s that was not saved stays a card, and saving it again shows it',
  async (model, entry) => {
    const feature = await mountPossibilityReportScreen(model);
    try {
      const earlier = await feature.ask('shortcut', 'health');
      const undo = await feature.failSaves();
      const text = await feature.ask(entry, 'memory');
      expect(feature.drawn()).toBe('card');
      expect(feature.session().error).toContain(saveFailed);
      await feature.expectShown(earlier);
      await feature.reread();
      await feature.expectShown(earlier);
      await undo();
      await feature.retrySave();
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

test('a report that was never saved leaves the earlier one after a restart', async () => {
  const feature = await mountPossibilityReportScreen('apple');
  try {
    const earlier = await feature.ask('shortcut', 'health');
    await feature.failSaves();
    await feature.ask('button', 'memory');
    await feature.reopen();
    await feature.expectShown(earlier);
  } finally {
    await feature.close();
  }
});

test.each(['shortcut', 'button', 'typed'] as const)(
  'a partial answer to the %s that was not saved is prose before and after it is saved again',
  async entry => {
    const feature = await mountPossibilityReportScreen('apple');
    try {
      const earlier = await feature.ask('shortcut', 'health');
      const undo = await feature.failSaves();
      await feature.ask(entry, 'partial');
      expect(feature.drawn()).toBe('prose');
      expect(feature.session().error).toContain(saveFailed);
      await feature.expectShown(earlier);
      await undo();
      await feature.retrySave();
      expect(feature.drawn()).toBe('prose');
      await waitFor(() => expect(feature.session().error).toBe(replyNotice));
      await feature.expectShown(earlier);
    } finally {
      await feature.close();
    }
  },
);

// A typed complete report that cites a memory stays a card when saving fails and succeeds on retry.
test('a typed memory report keeps its card form when it is saved again', async () => {
  const feature = await mountPossibilityReportScreen('apple');
  try {
    const undo = await feature.failSaves();
    const text = await feature.ask('typed', 'memory');
    expect(feature.drawn()).toBe('card');
    expect(feature.session().error).toContain(saveFailed);
    await undo();
    await feature.retrySave();
    expect(feature.drawn()).toBe('card');
    expect(feature.session().error).toBe('');
    await feature.expectShown(text);
  } finally {
    await feature.close();
  }
});

test.each(['shortcut', 'button'] as const)(
  'a partial literature answer to the %s is a reply and the earlier report stays',
  async entry => {
    const feature = await mountPossibilityReportScreen('apple');
    try {
      const earlier = await feature.ask('shortcut', 'health');
      const partial = await feature.ask(entry, 'partial literature');
      expect(feature.session().messages.at(-1)!.content).toContain(partial);
      expect(feature.drawn()).toBe('prose');
      expect(feature.session().error).toBe(replyNotice);
      for (const restart of [false, true]) {
        if (restart) await feature.reopen();
        await feature.expectShown(earlier);
        expect(
          feature.widget().queryByText(partial, { exact: false }),
        ).toBeNull();
      }
    } finally {
      await feature.close();
    }
  },
);
