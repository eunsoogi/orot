import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { AppState } from 'react-native';
import { act } from '@testing-library/react-native';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  mountPossibilityReportScreen,
  replyNotice,
  type PossibilityEntry,
} from '../testSupport/possibilityReportScreen';
import * as finalization from '../../../ragConversation/conversationFinalizationDiagnostics';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { selectPossibilityCandidates } from '../../../generatedReports/selectPossibilityCandidates';

jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();
afterEach(() => jest.restoreAllMocks());

const entries: readonly PossibilityEntry[] = ['shortcut', 'button', 'typed'];

test.each(
  (['health', 'memory', 'mixed', 'literature'] as const).flatMap(form =>
    entries.map(entry => [form, entry] as const),
  ),
)(
  '%s via %s saves with its proof and appears on the screen across reopen',
  async (form, entry) => {
    const feature = await mountPossibilityReportScreen('apple');
    try {
      const text = await feature.ask(entry, form);
      expect(feature.drawn()).toBe('card');
      expect(feature.session().error).toBe('');
      await feature.expectShown(text);
      const ids = await feature.savedIds();
      const stored = await feature.storage().read(ids.at(-1)!);
      if (form === 'health') {
        expect(stored?.possibilityOriginal).toBeDefined();
        expect(stored?.possibilityOverviewOriginal).toBeUndefined();
      } else {
        expect(stored?.possibilityOriginal).toBeUndefined();
        expect(stored?.possibilityOverviewOriginal).toBeDefined();
      }
      expect(stored?.possibilityConversationOnly).toBeUndefined();
      await feature.reopen();
      await feature.expectShown(text);
    } finally {
      await feature.close();
    }
  },
);

test.each(entries)(
  'a clarifying question via %s stays a reply with the notice and keeps the earlier report',
  async entry => {
    const feature = await mountPossibilityReportScreen('apple');
    try {
      const earlier = await feature.ask('shortcut', 'health');
      await feature.expectShown(earlier);
      const question = await feature.ask(entry, 'question');
      expect(feature.drawn()).toBe('prose');
      expect(feature.session().error).toBe(replyNotice);
      await feature.expectShown(earlier);
      expect(
        feature.widget().queryByText(question, { exact: false }),
      ).toBeNull();
      await feature.reopen();
      await feature.expectShown(earlier);
    } finally {
      await feature.close();
    }
  },
);

test('a typed memory report stays a card when first source capture fails and succeeds on retry', async () => {
  const feature = await mountPossibilityReportScreen('apple');
  try {
    let failOnce = true;
    const original = finalization.observeConversationFinalization;
    const spy = jest
      .spyOn(finalization, 'observeConversationFinalization')
      .mockImplementation(async (stage, run) => {
        if (stage === 'conversation_retention_capture' && failOnce) {
          failOnce = false;
          throw new Error('Synthetic source capture failure');
        }
        return original(stage, run);
      });
    try {
      const text = await feature.ask('typed', 'memory');
      expect(feature.drawn()).toBe('card');
      expect(feature.session().error).toContain('답변을 저장하지 못했어요.');
      await feature.retrySave();
      expect(feature.drawn()).toBe('card');
      expect(feature.session().error).toBe('');
      await feature.expectShown(text);
      await feature.reopen();
      await feature.expectShown(text);
    } finally {
      spy.mockRestore();
    }
  } finally {
    await feature.close();
  }
});

test('a memory-citing report stays shown after memory edit/delete and background return, and is excluded from new evidence', async () => {
  const feature = await mountPossibilityReportScreen('apple');
  const previousState = AppState.currentState;
  try {
    const text = await feature.ask('typed', 'memory');
    await feature.expectShown(text);
    const id = (await feature.savedIds()).at(-1)!;
    const memories = new SqlCipherAgentMemoryStorage(feature.database());
    const [memory] = await memories.listRecords();
    expect(memory).toBeDefined();
    // Edit then delete the cited memory; display stays while new evidence excludes it.
    await memories.append({
      ...memory!,
      text: '수정된 합성 기억 내용',
    });
    await feature.reread();
    await feature.expectShown(text);
    await memories.tombstone(memory!.id);
    await feature.reread();
    await feature.expectShown(text);
    // Leaving and returning to the app keeps the rendered report intact.
    await act(async () => {
      AppState.currentState = 'background';
      AppState.currentState = 'active';
    });
    await feature.expectShown(text);
    await feature.reopen();
    await feature.expectShown(text);
    const strict = await selectPossibilityCandidates(
      feature.database(),
      undefined,
      'strict',
    );
    expect(strict.some(row => row.id === id)).toBe(false);
    const stored = (await feature.storage().read(id))!;
    const active = await feature.storage().readPossibilityOriginal({
      artifactId: id,
      createdAt: stored.createdAt,
      lease: { id: stored.sessionId, version: 0 },
      current: () => true,
      confirmProtected: async () => true,
    });
    expect(active).toBeNull();
  } finally {
    AppState.currentState = previousState;
    await feature.close();
  }
});
