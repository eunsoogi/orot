import { act, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import type { SaveCall } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { conversationInApp } from './conversationInApp';
import { activeSessionExecution } from './continuousSessionFixture';
import { submitPossibilityFixture as submit } from './semanticPossibilityBookmarkFixture';

export type Interruption = 'background' | 'voice ended' | 'newer utterance';

/** Remember requests through the app's own screen or voice turns, model
 * choice, session, confirmation and store. Only the model is synthetic. */
export async function rememberInApp(
  providerId: string,
  input: {
    readonly words: string;
    readonly statement?: string;
    readonly call?: SaveCall;
    /** Said or typed first, so the conversation holds a stored answer. */
    readonly before?: readonly string[];
    readonly spoken: boolean;
    readonly decline?: true;
    /** The setting that keeps reply preferences without asking. */
    readonly automatic?: true;
    /** Makes the same request a second time and reports that one. */
    readonly again?: true;
    /** Happens while the confirmation is on screen, before it is accepted. */
    readonly meanwhile?: Interruption;
  },
) {
  jest
    .mocked(conversationExecutionNative)
    .mockReturnValue(activeSessionExecution());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const f = await conversationInApp(providerId, {
    model: { statement: input.statement, call: input.call, holdCall: true },
    automatic: input.automatic === true,
    execution: () => activeSessionExecution(),
  });
  const { app, model, say, session } = f;
  const { steps, offered, renewCall } = model;
  /** Sends one message and waits for its answer or its confirmation. */
  const send = async (words: string) => {
    const shown = session()?.messages.length ?? 0;
    let answer: Promise<string | undefined> | undefined;
    if (input.spoken)
      await act(async () => {
        answer = say(words).catch(() => undefined);
      });
    else await submit(words);
    const settled = () =>
      !session().busy &&
      (session().messages.length > shown + 1 || Boolean(session().error));
    await waitFor(() =>
      expect(alert.mock.calls.length > 0 || settled()).toBe(true),
    );
    return { answer: () => answer, settled };
  };
  const interrupt = {
    background: async () => app.move('background'),
    'voice ended': async () => f.endSpeech(),
    async 'newer utterance'() {
      f.endSpeech();
      await waitFor(() => expect(session().busy).toBe(false));
      await say('다른 이야기를 할게요.').catch(() => undefined);
    },
  } satisfies Record<Interruption, () => Promise<unknown>>;
  try {
    for (const words of input.before ?? []) {
      const { answer } = await send(words);
      await act(async () => {
        await answer();
      });
    }
    const heard = session()?.messages.at(-1)?.content;
    const request = async () => {
      alert.mockClear();
      renewCall();
      const { answer, settled } = await send(input.words);
      const asked = alert.mock.calls.map(([, message]) => message);
      if (asked.length) {
        if (input.meanwhile) await act(interrupt[input.meanwhile]);
        await pressAlertButton(alert, input.decline ? 0 : 1);
      }
      await waitFor(() => expect(settled()).toBe(true));
      return { asked, answer: await answer() };
    };
    let result = await request();
    if (input.again) result = await request();
    await act(async () => {
      await Promise.all(f.settlements);
    });
    return {
      steps,
      offered,
      ...result,
      /** The answer that `before` ended with, as the conversation shows it. */
      heard,
      saved: await f.savedNotes(),
      savedAnswers: await f.storage.listSavedConversationAnswers(),
      shown: session().messages.at(-1)?.content,
    };
  } finally {
    await f.close();
  }
}
