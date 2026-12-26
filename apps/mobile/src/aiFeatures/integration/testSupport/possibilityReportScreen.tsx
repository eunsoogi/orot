import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { conversationAssistantTextFormat } from '../../../ragConversation/conversationReportPresentation';
import { parsePossibilityConversationReport } from '../../../ragConversation/conversationReportTemplate';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { notifyConversationVisibilityChanged } from '../../../storage/conversationVisibilityEvents';
import {
  possibilityAnswerForms,
  type PossibilityAnswerForm,
} from './possibilityAnswerForms';
import { mountPossibilityReportFeature } from './possibilityFollowUpRoutingFixture';
import { stockConversationTemplateTransport } from './stockConversationTemplateTransport';
import { submitOverviewPrompt } from './submitOverviewPrompt';

export const possibilityModels = ['apple', 'chatgpt'] as const;
/** The conversation shortcut, the button on the screen, the person's words. */
export type PossibilityEntry = 'shortcut' | 'button' | 'typed';
export const replyNotice =
  '질병 가능성 보고서는 만들어지지 않았어요. 답변은 대화에 남겼어요.';
export const loadError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';

/** The conversation and the Disease Possibility screen, mounted together over
 * one synthetic archive with the app's own wiring. Only model replies are
 * synthetic. */
export async function mountPossibilityReportScreen(
  model: (typeof possibilityModels)[number],
) {
  const answers = possibilityAnswerForms();
  stockConversationTemplateTransport(
    model,
    () => 'possibilities',
    answers.workflow,
  );
  const feature = await mountPossibilityReportFeature(runRagConversationTurn, {
    memoryAndLiterature: true,
  });
  await feature.mount();
  const session = () => {
    const { activeId, sessions } = feature.conversationSessions().getSnapshot();
    return sessions.find(row => row.id === activeId)!;
  };
  const widget = () =>
    within(screen.getByTestId('overview-possibility-artifact'));
  const press = async (id: string) => {
    await waitFor(() => expect(screen.getByTestId(id)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(id));
  };
  return {
    ...feature,
    session,
    /** Ask once and wait for the answer. Returns its identifying text. */
    async ask(
      entry: PossibilityEntry,
      form: PossibilityAnswerForm,
      name?: string,
    ) {
      const text = answers.next(form, name);
      const before = session()?.messages.length ?? 0;
      if (entry === 'shortcut') await press('conversation-open-possibilities');
      else if (entry === 'button') await press('overview-create-possibility');
      else
        await submitOverviewPrompt(
          '기록에 근거해서 어떤 질환 가능성이 있는지 보고서를 작성해 줘',
          { waitForEnabled: true },
        );
      await waitFor(
        () => {
          expect(session().busy).toBe(false);
          expect(session().messages.length).toBeGreaterThan(before + 1);
        },
        { timeout: 12_000 },
      );
      return text;
    },
    /** How the conversation draws the newest answer. */
    drawn() {
      const last = session().messages.at(-1)!;
      if (conversationAssistantTextFormat(last) === 'prose') return 'prose';
      return parsePossibilityConversationReport(last.content)
        ? 'card'
        : 'other';
    },
    async expectShown(text: string) {
      expect(
        await widget().findByText(text, { exact: false }, { timeout: 5000 }),
      ).toBeVisible();
      expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
    },
    widget,
    /** The event that the app sends after a conversation is hidden or shown. */
    async reread() {
      await act(async () =>
        notifyConversationVisibilityChanged(undefined, undefined),
      );
    },
    /** Until undone, no answer can be stored. */
    async failSaves() {
      const database = feature.database();
      await database.execute(
        `CREATE TEMP TRIGGER fail_answer_save BEFORE INSERT ON conversation_artifacts
         BEGIN SELECT RAISE(ABORT, 'Synthetic save failure'); END`,
      );
      return () => database.execute('DROP TRIGGER temp.fail_answer_save');
    },
    async retrySave() {
      const store = feature.conversationSessions();
      await act(() => store.retrySave(store.getSnapshot().activeId!));
      expect(session().unsavedCount).toBe(0);
    },
    async savedIds() {
      const { rows } = await feature
        .database()
        .execute('SELECT id FROM conversation_artifacts ORDER BY created_at');
      return rows.map(row => String(row.id));
    },
    /** The rows exactly as stored, to prove that nothing rewrote them. */
    async storedRows() {
      return (
        await feature
          .database()
          .execute(
            'SELECT id, created_at, result_json FROM conversation_artifacts ORDER BY created_at',
          )
      ).rows;
    },
  };
}
