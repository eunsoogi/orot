// First: it replaces native modules before anything loads them.
import {
  continueButton,
  healthLookupApp,
  lookupQuestion,
  type HealthLookupApp,
} from '../testSupport/healthLookupApp';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../../i18n';
import type { SelectableModel } from '../testSupport/closedAnswerRoutes';
import { settingsApprove } from '../testSupport/settingsApprove';
import { onceStored, storedCopies } from '../testSupport/onceStored';
import {
  savedResultNames,
  savedResults,
  savedText,
} from '../testSupport/savedResultLookups';
import {
  lookupRecords,
  lookupTopics,
} from '../testSupport/healthLookupRecords';
import { lookupAnswer, type Lookup } from '../testSupport/healthLookupScript';

type Topic = keyof typeof lookupRecords;
type Write = (app: HealthLookupApp) => Promise<unknown>;

const whileAsked = (f: HealthLookupApp, run: () => Promise<void>) => {
  const { authorize } = f.consent;
  f.consent.authorize = async request => {
    await run();
    return authorize(request);
  };
};
const both = (topic: Topic) => async (f: HealthLookupApp) => {
  await lookupRecords[topic].found(f);
  await lookupRecords[topic === 'symptoms' ? 'measurements' : 'symptoms'].found(
    f,
  );
};

/** The request with the lookup result asks about sending it. `write` runs
 * while that question is open, or once the lookup read the text `after`. */
async function asked(
  model: SelectableModel,
  input: { lookup: Lookup; save: Write; write: Write; after?: string | RegExp },
  check: (f: HealthLookupApp, questions: number) => Promise<void>,
  prepare = (_f: HealthLookupApp) => {},
) {
  const f = await healthLookupApp(model, input.lookup);
  try {
    const app = await f.launch();
    await input.save(f);
    prepare(f);
    const { after, write } = input;
    const read = after ? onceStored(f, after, write) : () => {};
    let questions = 0;
    whileAsked(f, async () => {
      if (f.model.looked() && !questions++ && !after) await write(f);
    });
    await app.ask(lookupQuestion);
    read();
    const view = await f.show(app);
    await check(f, questions);
    await view.unmount();
    app.store.dispose();
  } finally {
    f.close();
  }
}
const record = (topic: Topic, write: Write = lookupRecords[topic].deleted) => ({
  ...{ lookup: { topic }, save: both(topic), write },
});
const refused = async (f: HealthLookupApp, questions: number) => {
  await waitFor(() =>
    expect(
      screen.getByText(t('ragConversation.failureReadRecordDeleted')),
    ).toBeTruthy(),
  );
  expect(questions).toBe(1);
  expect(f.bodies).toHaveLength(1);
};
const answered = async (f: HealthLookupApp) => {
  expect(await screen.findByText(lookupAnswer, { exact: false })).toBeTruthy();
  expect(f.bodies).toHaveLength(2);
};

// Activity, sleep and medications go through the Apple Health sync.
test.each(lookupTopics)(
  'a request is not sent when its record is deleted while the person is asked: %s',
  topic =>
    asked('openai', record(topic), async (f, questions) => {
      await refused(f, questions);
      expect(await f.count('conversation_artifacts')).toBe(0);
    }),
  60_000,
);

test.each([
  ['symptoms', 'Synthetic symptom'],
  // Match the numeric fact, not a request ID that ends in the same digits.
  ['activity', /"minimumSample\\*":\s*\[700,/u],
] as const)(
  'a request is not sent when its record is deleted after the read and before the question: %s',
  (topic, after) => asked('openai', { ...record(topic), after }, refused),
  60_000,
);

test.each(
  savedResultNames.flatMap(name =>
    ([undefined, savedText] as const).map(
      after => [name, after ? 'before' : 'during', after] as const,
    ),
  ),
)(
  'a request is not sent when the saved %s that it read is deleted %s the question',
  (name, _when, after) => {
    const { lookup, save, remove: write } = savedResults[name];
    return asked('openai', { lookup, save, write, after }, refused);
  },
  60_000,
);

test.each(lookupTopics)(
  'a request is sent when its record is edited while the person is asked: %s',
  topic =>
    asked('openai', record(topic, lookupRecords[topic].edited), answered),
  60_000,
);

test(
  'a request is sent when a record that it did not read is deleted',
  () =>
    asked(
      'openai',
      record('measurements', lookupRecords.symptoms.deleted),
      answered,
    ),
  60_000,
);

test(
  'a model on this device asks nothing and answers',
  () =>
    asked('apple', record('measurements'), async (f, questions) => {
      expect(questions).toBe(0);
      await answered(f);
    }),
  60_000,
);

// The port of the app loses its Settings mark in several wrappers. The same
// request still tells that Settings approved it.
test.each([undefined, 'Synthetic symptom'])(
  'an answer that Settings approve never stops and goes on after a deletion: read %s',
  after =>
    asked(
      'openai',
      { ...record('symptoms'), after },
      f => answered(f),
      f => {
        f.consent.authorize = settingsApprove;
      },
    ),
  60_000,
);

const originalSymptom = 'Synthetic symptom';
async function editAndDeleteReadSymptom(f: HealthLookupApp) {
  expect(await storedCopies(f)).toContain(originalSymptom);
  await lookupRecords.symptoms.edited(f);
  await lookupRecords.symptoms.deleted(f);
}

test.each(['authorized', 'withdrawn'] as const)(
  'the first decision clears the deleted symptom from recovery on the current database: %s',
  decision =>
    asked(
      'openai',
      record('symptoms', async f => {
        await editAndDeleteReadSymptom(f);
        if (decision === 'withdrawn') f.withdrawConsent();
      }),
      async (f, questions) => {
        await refused(f, questions);
        expect(await storedCopies(f)).not.toContain(originalSymptom);
        expect(await f.count('conversation_artifacts')).toBe(0);
      },
    ),
  60_000,
);

test.each(['authorized', 'withdrawn'] as const)(
  'a resumed decision clears the deleted symptom from recovery on the current database: %s',
  async decision => {
    const f = await healthLookupApp('openai', { topic: 'symptoms' });
    try {
      await lookupRecords.symptoms.found(f);
      const ended = await f.launch();
      await f.askAndStop(ended);
      ended.store.dispose();
      await f.restart();
      const app = await f.launch();
      const view = await f.show(app);
      const from = f.bodies.length;
      await waitFor(() => expect(continueButton()).not.toBeNull());
      let questions = 0;
      whileAsked(f, async () => {
        if (!questions++) {
          await editAndDeleteReadSymptom(f);
          if (decision === 'withdrawn') f.withdrawConsent();
        }
      });
      await act(async () => {
        fireEvent.press(continueButton()!);
      });
      await waitFor(() =>
        expect(
          screen.getByText(t('ragConversation.failureReadRecordDeleted')),
        ).toBeTruthy(),
      );
      expect(questions).toBe(1);
      expect(continueButton()).toBeNull();
      expect(f.sentSince(from)).toEqual([]);
      expect(await storedCopies(f)).not.toContain(originalSymptom);
      expect(await f.count('conversation_artifacts')).toBe(0);
      await view.unmount();
      app.store.dispose();
    } finally {
      f.close();
    }
  },
  60_000,
);
