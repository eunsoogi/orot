// First: it replaces native modules before anything loads them.
import {
  continueButton,
  healthLookupApp,
  lookupQuestion,
  type HealthLookupApp,
} from '../testSupport/healthLookupApp';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { HISTORICAL_ARTIFACT_MESSAGE } from '../../../ragConversation/historicalArtifactAnswer';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { SelectableModel } from '../testSupport/closedAnswerRoutes';
import { lookupRecords } from '../testSupport/healthLookupRecords';
import { lookupAnswer, type Lookup } from '../testSupport/healthLookupScript';
import {
  savedResultNames,
  savedResults,
  savedText,
} from '../testSupport/savedResultLookups';

type Write = (app: HealthLookupApp) => Promise<unknown>;
const models = ['apple', 'openai'] as const;
const changed = () =>
  screen.queryByText(t('ragConversation.failureReadRecordDeleted'));

/** Run this once, after the running question stored a result with the text. */
function onceStored(f: HealthLookupApp, text: string, run: Write) {
  const { db } = f;
  const transaction = db.transaction.bind(db);
  let done = false;
  db.transaction = async work => {
    const result = await transaction(work);
    if (!done && (await copies(f)).includes(text)) {
      done = true;
      await run(f);
    }
    return result;
  };
  return () => expect(done).toBe(true);
}
/** All that is stored to continue a question. */
const copies = async ({ db }: HealthLookupApp) => {
  const stored = await Promise.all(
    [
      'SELECT input, result FROM conversation_operation_journal',
      'SELECT * FROM conversation_cold_resumes',
      'SELECT * FROM conversation_steering_bindings',
    ].map(sql => db.execute(sql)),
  );
  return JSON.stringify(stored.map(({ rows }) => rows));
};

const opened = async (
  model: SelectableModel,
  lookup: Lookup,
  run: (f: HealthLookupApp) => Promise<void>,
) => {
  const f = await healthLookupApp(model, lookup);
  try {
    await run(f);
  } finally {
    f.close();
  }
};
/** The app starts again and shows the question that waits. */
async function reopened(f: HealthLookupApp, check: () => Promise<void>) {
  await f.restart();
  const app = await f.launch();
  const view = await f.show(app);
  await check();
  await view.unmount();
  app.store.dispose();
}

test.each(
  models.flatMap(model =>
    (['symptoms', 'measurements'] as const).map(
      deleted => [model, deleted] as const,
    ),
  ),
)(
  'an answer that read symptoms, paused and goes on in the same run of the app with %s after the deletion of %s',
  (model, deleted) =>
    opened(model, { topic: 'symptoms' }, async f => {
      await lookupRecords.symptoms.found(f);
      await lookupRecords.measurements.found(f);
      const app = await f.launch();
      const ran = onceStored(
        f,
        'Synthetic symptom',
        lookupRecords[deleted].deleted,
      );
      let from = 0;
      await f.askAndStop(app, () => {
        from = f.bodies.length;
        return true;
      });
      ran();
      const view = await f.show(app);
      const read = deleted === 'symptoms';
      expect(f.sentSince(from)).toHaveLength(read ? 0 : 1);
      await waitFor(() => expect(Boolean(changed())).toBe(read));
      expect(await copies(f)).not.toContain('Synthetic symptom');
      await view.unmount();
      app.store.dispose();
    }),
  60_000,
);

test.each([
  ...savedResultNames.map(name => ['openai', name] as const),
  ['apple', 'conversation'] as const,
])(
  'a saved result deleted while an answer reads it leaves no copy with %s: %s',
  (model, name) =>
    opened(model, savedResults[name].lookup, async f => {
      const app = await f.launch();
      await savedResults[name].save(f);
      const ran = onceStored(f, savedText, savedResults[name].remove);
      await f.askAndStop(app);
      ran();
      expect(await copies(f)).not.toContain(savedText);
      app.store.dispose();
      const from = f.bodies.length;
      await reopened(f, async () => {
        await waitFor(() => expect(changed()).toBeTruthy());
        expect(continueButton()).toBeNull();
      });
      expect(f.sentSince(from)).toEqual([]);
    }),
  60_000,
);

test.each([
  ...savedResultNames.map(name => ['openai', name] as const),
  ['apple', 'conversation'] as const,
])(
  'an answer that an earlier build paused ends when a saved result is deleted with %s: %s',
  (model, name) =>
    opened(model, savedResults[name].lookup, async f => {
      const ended = await f.launch();
      await savedResults[name].save(f);
      await f.askAndStop(ended);
      expect(await copies(f)).toContain(savedText);
      ended.store.dispose();
      // That build did not store what the answer had read.
      await f.db.execute('DELETE FROM conversation_waiting_reads');
      await savedResults[name].remove(f);
      expect(await copies(f)).not.toContain(savedText);
      await reopened(f, async () => {
        await waitFor(() => expect(changed()).toBeTruthy());
        expect(continueButton()).toBeNull();
      });
    }),
  60_000,
);

test.each(models)(
  'an answer that read a conversation which is hidden now continues with %s',
  model =>
    opened(model, savedResults.conversation.lookup, async f => {
      const ended = await f.launch();
      await savedResults.conversation.save(f);
      await f.askAndStop(ended);
      ended.store.dispose();
      const from = f.bodies.length;
      await createConversationArtifactStorage(f.db).hideSession('older', 0);
      await reopened(f, async () => {
        await waitFor(() => expect(continueButton()).not.toBeNull());
        await act(async () => {
          fireEvent.press(continueButton()!);
        });
        expect(
          await screen.findByText(HISTORICAL_ARTIFACT_MESSAGE, {
            exact: false,
          }),
        ).toBeTruthy();
      });
      expect(f.sentSince(from)).toHaveLength(1);
      expect(await f.count('conversation_artifacts')).toBe(2);
    }),
  60_000,
);

const symptomLookups = {
  'a period': { topic: 'symptoms' },
  'a record': {
    topic: 'symptoms',
    tool: {
      name: 'local-personal-records',
      arguments: { query: 'symptom' },
    },
  },
} satisfies Record<string, Lookup>;

const deletions = {
  'the symptom': lookupRecords.symptoms.deleted,
  async 'a record that it did not read'(f) {
    await lookupRecords.measurements.added(f);
    await f.repository.delete('health_observation', 'second');
  },
} satisfies Record<string, Write>;

test.each(
  models.flatMap(model =>
    (['a period', 'a record'] as const).flatMap(name =>
      (Object.keys(deletions) as (keyof typeof deletions)[]).map(
        deleted => [model, name, deleted] as const,
      ),
    ),
  ),
)(
  'the next question with %s gets an answer over %s of symptoms after the deletion of %s',
  (model, name, deleted) =>
    opened(model, symptomLookups[name], async f => {
      await lookupRecords.symptoms.found(f);
      const app = await f.launch();
      const ran = onceStored(f, 'Synthetic symptom', deletions[deleted]);
      await app.ask(lookupQuestion);
      ran();
      expect(await f.count('conversation_artifacts')).toBe(1);
      const from = f.bodies.length;
      await app.ask('앞의 답을 설명해 주세요.');
      expect(f.bodies.length).toBeGreaterThan(from);
      expect(f.sentSince(from).join().includes(lookupAnswer)).toBe(
        deleted === 'a record that it did not read',
      );
      app.store.dispose();
    }),
  60_000,
);
