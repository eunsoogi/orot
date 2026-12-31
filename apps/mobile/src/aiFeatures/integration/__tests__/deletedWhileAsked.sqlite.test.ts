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
import {
  lookupRecords,
  lookupTopics,
} from '../testSupport/healthLookupRecords';
import { lookupAnswer } from '../testSupport/healthLookupScript';

type Topic = keyof typeof lookupRecords;
type Write = (app: HealthLookupApp) => Promise<unknown>;

const whileAsked = (f: HealthLookupApp, run: () => Promise<void>) => {
  const { authorize } = f.consent;
  f.consent.authorize = async () => {
    await run();
    return authorize();
  };
};

/** The request with the lookup result asks about sending it, and `during` runs
 * while that question is open. */
async function asked(
  model: SelectableModel,
  topic: Topic,
  during: Write,
  check: (f: HealthLookupApp, questions: number) => Promise<void>,
) {
  const f = await healthLookupApp(model, { topic });
  try {
    await lookupRecords[topic].found(f);
    await lookupRecords[
      topic === 'symptoms' ? 'measurements' : 'symptoms'
    ].found(f);
    const app = await f.launch();
    let questions = 0;
    whileAsked(f, async () => {
      if (f.model.looked() && !questions++) await during(f);
    });
    await app.ask(lookupQuestion);
    const view = await f.show(app);
    await check(f, questions);
    await view.unmount();
    app.store.dispose();
  } finally {
    f.close();
  }
}
const answered = async (f: HealthLookupApp) => {
  expect(await screen.findByText(lookupAnswer, { exact: false })).toBeTruthy();
  expect(f.bodies).toHaveLength(2);
};

// Activity, sleep and medications go through the Apple Health sync.
test.each(lookupTopics)(
  'a request is not sent when its record is deleted while the person is asked: %s',
  topic =>
    asked(
      'openai',
      topic,
      lookupRecords[topic].deleted,
      async (f, questions) => {
        await waitFor(() =>
          expect(
            screen.getByText(t('ragConversation.failureReadRecordDeleted')),
          ).toBeTruthy(),
        );
        expect(questions).toBe(1);
        expect(f.bodies).toHaveLength(1);
        expect(await f.count('conversation_artifacts')).toBe(0);
      },
    ),
  60_000,
);

test.each(lookupTopics)(
  'a request is sent when its record is edited while the person is asked: %s',
  topic => asked('openai', topic, lookupRecords[topic].edited, answered),
  60_000,
);

test(
  'a request is sent when a record that it did not read is deleted',
  () =>
    asked('openai', 'measurements', lookupRecords.symptoms.deleted, answered),
  60_000,
);

test(
  'a model on this device asks nothing and answers',
  () =>
    asked(
      'apple',
      'measurements',
      lookupRecords.measurements.deleted,
      async (f, questions) => {
        expect(questions).toBe(0);
        await answered(f);
      },
    ),
  60_000,
);

test('a continued answer is not sent when its record is deleted while the person is asked', async () => {
  const f = await healthLookupApp('openai', { topic: 'measurements' });
  try {
    await lookupRecords.measurements.found(f);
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
      if (!questions++) await lookupRecords.measurements.deleted(f);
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
    await view.unmount();
    app.store.dispose();
  } finally {
    f.close();
  }
}, 60_000);
