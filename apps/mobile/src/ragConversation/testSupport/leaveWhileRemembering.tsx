import { act, waitFor } from '@testing-library/react-native';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationInApp } from './conversationInApp';
import { departingApp } from './departingApp';
import { submitPossibilityFixture as submit } from './semanticPossibilityBookmarkFixture';

type App = ReturnType<typeof departingApp>;
type InApp = Parameters<typeof conversationInApp>[1];
export const preference = '앞으로 답변은 짧게 받고 싶어요.';

/** The moments of one answer that keeps the person's own words by itself. */
export interface Moments {
  /** The model was asked and has not answered. */
  readonly answering?: (app: App) => void;
  /** The answer is stored and shown, and the first write of the memory has
   * begun and is not committed. */
  readonly writing?: (app: App) => void;
}

/** Lets everything that can still run without the person or iOS run. */
export const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 60; turn += 1)
      await new Promise<void>(resolve => {
        setImmediate(resolve);
      });
  });

/** One request to the mounted Conversation screen, or one spoken turn. The
 * person leaves and returns at the given moments. */
export async function leaveWhileRemembering(
  providerId: string,
  input: Moments & {
    readonly spoken?: true;
    readonly options?: InApp['options'];
    readonly retention?: InApp['retention'];
    readonly databasePath?: string;
    /** The model writes its answer only after `release`. */
    readonly heldAnswer?: true;
    readonly failingSave?: true;
    /** What the model looks up before it answers. */
    readonly calls?: InApp['model']['calls'];
  },
) {
  let app!: App;
  let release = () => {};
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let writes = 0;
  const f = await conversationInApp(providerId, {
    automatic: true,
    databasePath: input.databasePath,
    options: input.options,
    retention: input.retention,
    systemCall: true,
    execution: display => {
      app = departingApp(display.move);
      return app.execution;
    },
    model: {
      calls: input.calls,
      changes: [savedWords(preference)],
      async onAsk(proposes) {
        if (!proposes) return;
        input.answering?.(app);
        if (input.heldAnswer) await held;
      },
    },
    onSave(save) {
      const pending = input.failingSave
        ? Promise.reject(new Error('Synthetic storage failure.'))
        : save();
      writes += 1;
      if (writes === 1) input.writing?.(app);
      return pending;
    },
  });
  const wrote = async () =>
    Number(
      (await f.database.execute('SELECT total_changes() AS written')).rows[0]!
        .written,
    );
  await f.ready();
  const shown = () => ({
    messages: f.session().messages.map(message => message.content),
    error: f.session().error,
  });
  if (input.spoken)
    await act(async () => {
      f.say(preference).catch(() => undefined);
    });
  else await submit(preference);
  await settle();
  return {
    ...f,
    os: app,
    release,
    /** The next answer of the model stays open until the returned release. */
    holdNextAnswer() {
      const answer = f.model.generate.getMockImplementation()!;
      let finish = () => {};
      const open = new Promise<void>(resolve => {
        finish = resolve;
      });
      f.model.generate.mockImplementationOnce(async sent => {
        await open;
        return answer(sent);
      });
      return finish;
    },
    shown,
    /** Everything that must stand still while the app is away or locked. */
    activity: async () => ({
      steps: f.model.steps.length,
      saves: f.settlements.length,
      written: await wrote(),
    }),
    /** One change that iOS reports, and everything that follows from it. */
    async happens(change: () => unknown) {
      await act(async () => {
        await change();
      });
      await settle();
    },
    /** An answer that was paused goes on only when the person asks for it. */
    async goOn() {
      const { continueWorkflow } = f.session();
      if (!continueWorkflow) return;
      await act(async () => continueWorkflow());
      await settle();
    },
    answered: () => waitFor(() => expect(f.session().busy).toBe(false)),
  };
}
