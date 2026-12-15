import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  act,
  render,
  within,
  type RenderResult,
} from '@testing-library/react-native';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { finishRagConversation } from '../../aiFeatures/integration/finishRagConversation';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { Transcript, at } from '../testSupport/savedHistoryDisplayFixture';

const prompt = 'Synthetic ordinary question';
const opening = {
  callId: 'synthetic-opening',
  text: '함께 내용을 살펴볼게요.',
};
const answer = 'Synthetic stored final answer';

function observeApprovedReplies(ui: RenderResult) {
  expect(ui.getAllByText(opening.text)).toHaveLength(1);
  expect(ui.getAllByText(answer)).toHaveLength(1);
  const ordered = ui.getByTestId('conversation-assistant-steering-sequence');
  const first = within(ordered).getByText(opening.text);
  const final = within(ordered).getByText(answer);
  const collect = (node: typeof ordered): string[] => {
    if (node === first) return [opening.text];
    if (node === final) return [answer];
    return node.children.flatMap(child =>
      typeof child === 'string' ? [] : collect(child),
    );
  };
  expect(collect(ordered)).toEqual([opening.text, answer]);
}

test('dismissing an owned live final preserves both approved replies after disk reopen', async () => {
  const directory = mkdtempSync(
    join(tmpdir(), 'orot-dismissed-final-history-'),
  );
  const path = join(directory, 'archive.sqlite');
  try {
    const liveDatabase = openSqliteTestDatabase(path);
    try {
      await prepareBorrowedDatabase(liveDatabase.database);
      const archive = createConversationArtifactStorage(liveDatabase.database);
      const ids = ['synthetic-session', 'synthetic-turn'];
      const live = createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => archive,
          createId: () => ids.shift()!,
          now: () => at(1),
        }),
      });
      const ui = await render(<Transcript store={live} />);
      try {
        await act(async () => {
          live.setDraft(1, prompt);
          await live.send(1, async (question, _history, signal, observer) => {
            if (!signal || !observer?.onReviewedOpening)
              throw new Error('Expected owned opening approval');
            await expect(
              observer.onReviewedOpening(opening, signal),
            ).resolves.toBe(true);
            const retention = createConversationRetentionBridge({
              signal,
              observer,
              question,
              providerId: 'synthetic-provider',
              modelId: 'synthetic-original',
              registry: new LocalEvidenceReferenceRegistry(),
            });
            retention.onValidatedEvidence([]);
            return finishRagConversation({
              outcome: { status: 'answer', answer, citations: [] },
              publicSearch: { status: 'success' },
              retention,
              signal,
              continuation: false,
            });
          });
        });
        observeApprovedReplies(ui);
        const final = live.getSnapshot().sessions[0]?.messages.at(-1);
        if (!final?.overviewPlainFinal)
          throw new Error('Expected a dismissible live final');
        await act(async () => live.dismissOverviewPlainFinal(1, final.id));
        expect(
          live.getSnapshot().sessions[0]?.dismissedOverviewPlainFinalId,
        ).toBe(final.id);
        // Dismissal is live presentation state. Keep the retained turn available to History.
        observeApprovedReplies(ui);
      } finally {
        await ui.unmount();
        live.dispose();
      }
    } finally {
      liveDatabase.close();
    }

    const reopenedDatabase = openSqliteTestDatabase(path);
    try {
      const archive = createConversationArtifactStorage(
        reopenedDatabase.database,
      );
      const readSavedHistoryDisplay = conversationSavedHistoryDisplayOption(
        async () => archive,
      );
      const restored = createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => archive,
          createId: () => 'unexpected-request',
          now: () => at(2),
        }),
        readSavedHistoryDisplay,
        restoreSession: async () => {
          throw new Error('History opened the strict request reader');
        },
        restoreSessionPage: async () => {
          throw new Error('History opened the strict request page');
        },
      });
      const ui = await render(<Transcript store={restored} />);
      try {
        await act(async () => {
          await restored.attachExisting('synthetic-session', 0, at(1));
        });
        observeApprovedReplies(ui);
        expect(
          restored.getSnapshot().sessions[0]?.dismissedOverviewPlainFinalId,
        ).toBeUndefined();
      } finally {
        await ui.unmount();
        restored.dispose();
      }
    } finally {
      reopenedDatabase.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
