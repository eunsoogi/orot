import { act, waitFor } from '@testing-library/react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { conversationInApp } from './conversationInApp';
import { departingApp } from './departingApp';
import { submitPossibilityFixture as submit } from './semanticPossibilityBookmarkFixture';

type App = ReturnType<typeof departingApp>;
type InApp = Parameters<typeof conversationInApp>[1];
export const preference = '앞으로 답변은 짧게 받고 싶어요.';

/** Each request gets a later time, as in the app. */
export const passingTime: InApp['options'] = f => {
  let turn = 0;
  return {
    retention: createConversationSessionRetention({
      openStorage: async () => f.storage,
      createId: () => `later-${++turn}`,
      now: () => new Date(Date.UTC(2026, 10, 16, 0, 0, ++turn)).toISOString(),
    }),
  };
};

/** The moments of one answer that keeps the person's own words by itself. */
export interface Moments {
  /** The model can choose a memory now and has not chosen anything. */
  readonly asked?: (app: App) => void;
  /** The model made its call and the app has not recorded the choice. */
  readonly called?: (app: App) => void;
  /** The choice is recorded and the model has not been asked again. */
  readonly chosen?: (app: App) => void;
  /** The model is writing the answer after its choice. */
  readonly answering?: (app: App) => void;
  /** The first write of the memory has begun and is not committed. */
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
    /** The model marks the statement in its answer instead of calling a tool. */
    readonly marksInAnswer?: true;
    readonly options?: InApp['options'];
    readonly databasePath?: string;
    /** The setting that keeps the person's routines is on too. */
    readonly routines?: true;
    /** The model writes its answer only after `release`. */
    readonly heldAnswer?: true;
    readonly failingSave?: true;
  },
) {
  let app!: App;
  let release = () => {};
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let asked = false;
  let called = false;
  let writes = 0;
  const f = await conversationInApp(providerId, {
    automatic: true,
    databasePath: input.databasePath,
    options: input.options,
    routines: input.routines,
    systemCall: true,
    execution: display => {
      app = departingApp(display.move);
      return app.execution;
    },
    model: {
      ...(input.marksInAnswer
        ? { marksInAnswer: true }
        : {
            call: {
              name: ids.ordinaryMemory,
              arguments: { statement: preference },
            },
          }),
      async onAsk(choosesMemory) {
        if (choosesMemory && !asked) {
          asked = true;
          input.asked?.(app);
        }
        if (input.marksInAnswer ? !choosesMemory : !called) return;
        input.answering?.(app);
        if (input.heldAnswer) await held;
      },
      onCall() {
        called = true;
        input.called?.(app);
      },
    },
    sender: send => (question, history, signal, observer, entry) =>
      send(
        question,
        history,
        signal,
        observer && {
          ...observer,
          bindOrdinaryMemorySidecar(...binding) {
            const tool = observer.bindOrdinaryMemorySidecar?.(...binding);
            return (
              tool && {
                ...tool,
                async execute(call) {
                  const result = await tool.execute(call);
                  input.chosen?.(app);
                  return result;
                },
              }
            );
          },
        },
        entry,
      ),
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
