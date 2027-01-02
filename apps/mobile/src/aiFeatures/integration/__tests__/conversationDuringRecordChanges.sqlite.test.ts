// First: it replaces native modules before anything loads them.
import {
  healthLookupApp,
  lookupQuestion,
  type HealthLookupApp,
} from '../testSupport/healthLookupApp';
import { screen } from '@testing-library/react-native';
import { fenceClearedRecords } from '../../../localDataClear/clearedRecordFence';
import { notifyLocalDataCleared } from '../../../storage/localDataClearEvents';
import {
  addWeight,
  importRestingHeartRate,
  lookupRecords,
} from '../testSupport/healthLookupRecords';
import { lookupAnswer } from '../testSupport/healthLookupScript';
import { recordWritesDuringRun } from '../testSupport/recordWritesDuringRun';

type App = Awaited<ReturnType<HealthLookupApp['launch']>>;
const records = lookupRecords.measurements;
/** The on-device model and one that an account connects to. */
const models = ['apple', 'openai'] as const;

const conversation = (app: App) => {
  const { sessions, activeId } = app.store.getSnapshot();
  return sessions.find(session => session.id === activeId)!;
};
const saved = (f: HealthLookupApp) => f.count('conversation_artifacts');

async function withQuestion(
  model: (typeof models)[number],
  run: (f: HealthLookupApp, app: App) => Promise<void>,
) {
  const f = await healthLookupApp(model, { topic: 'measurements' });
  try {
    await records.found(f);
    const app = await f.launch();
    await run(f, app);
    app.store.dispose();
  } finally {
    f.close();
  }
}

/** The answer is on screen and stored, and a restarted app shows it again. */
async function expectAnswerKept(f: HealthLookupApp, app: App) {
  expect(conversation(app).error ?? '').toBe('');
  expect(conversation(app).messages.at(-1)).toMatchObject({
    role: 'assistant',
    content: expect.stringContaining(lookupAnswer),
  });
  expect(await saved(f)).toBe(1);
  await f.restart();
  const reopened = await f.launch();
  const view = await f.show(reopened);
  expect(await screen.findByText(lookupAnswer, { exact: false })).toBeVisible();
  await view.unmount();
  reopened.store.dispose();
}

describe.each(models)('a question to %s', model => {
  test.each([20, 150, 300, 600])(
    'is answered while a record is written every %s statements',
    every =>
      withQuestion(model, async (f, app) => {
        const writes = recordWritesDuringRun(f.db, every, count =>
          // The record that the answer cites, then one that it does not read.
          (count % 2
            ? importRestingHeartRate('other', 11, 60 + (count % 30))
            : addWeight('first', 66 + (count % 30)))(f),
        );
        await app.ask(lookupQuestion);
        const committed = await writes.stop();
        if (every === 20) expect(committed).toBeGreaterThan(1);
        expect(f.bodies).toHaveLength(2);
        await expectAnswerKept(f, app);
      }),
  );

  test.each(['added', 'edited', 'deleted'] as const)(
    'is answered from what it read when a record is %s during the model call',
    change =>
      withQuestion(model, async (f, app) => {
        let write: Promise<unknown> | undefined;
        f.model.beforeAnswer(() => {
          write ??= records[change](f);
        });
        await app.ask(lookupQuestion);
        await write;
        expect(f.bodies).toHaveLength(2);
        await expectAnswerKept(f, app);
      }),
  );

  test('keeps the answer it received when consent is withdrawn, and sends nothing more', () =>
    withQuestion(model, async (f, app) => {
      f.model.beforeAnswer(() => f.withdrawConsent());
      await app.ask(lookupQuestion);
      expect(f.bodies).toHaveLength(2);
      expect(await saved(f)).toBe(1);
      expect(conversation(app).messages.at(-1)).toMatchObject({
        content: expect.stringContaining(lookupAnswer),
      });
    }));

  test('leaves nothing behind when all local data is cleared during the model call', () =>
    withQuestion(model, async (f, app) => {
      let clear: Promise<unknown> | undefined;
      f.model.beforeAnswer(() => {
        clear ??= f.repository
          .deleteAllLocalData(tx => fenceClearedRecords(tx, []))
          .then(() => {
            notifyLocalDataCleared();
            app.store.invalidateAll();
          });
      });
      await app.ask(lookupQuestion);
      await clear;
      expect(await saved(f)).toBe(0);
      expect(await f.count('conversation_tool_events')).toBe(0);
      expect(JSON.stringify(app.store.getSnapshot().sessions)).not.toContain(
        lookupAnswer,
      );
    }));

  test('answers the next question after one was cancelled', () =>
    withQuestion(model, async (f, app) => {
      f.model.beforeAnswer(() =>
        app.store.cancel(app.store.getSnapshot().activeId),
      );
      await app.ask(lookupQuestion);
      expect(await saved(f)).toBe(0);
      f.model.beforeAnswer(() => {});
      f.model.lookUpAgain({ topic: 'measurements' });
      await records.edited(f);
      await app.ask('다음 질문이에요.');
      expect(await saved(f)).toBe(1);
      expect(conversation(app).messages.at(-1)).toMatchObject({
        content: expect.stringContaining(lookupAnswer),
      });
    }));
});

test('consent withdrawn before the answer is requested sends nothing more to the account', () =>
  withQuestion('openai', async (f, app) => {
    f.model.beforeLookup(() => f.withdrawConsent());
    await app.ask(lookupQuestion);
    expect(f.bodies).toHaveLength(1);
    expect(await saved(f)).toBe(0);
  }));
