// First: it replaces native modules before anything loads them.
import {
  continueButton,
  healthLookupApp,
  type HealthLookupApp,
} from '../testSupport/healthLookupApp';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { makeMeasurementObservation } from '../../../storage/testSupport/measurementPeriodFixture';
import type { SelectableModel } from '../testSupport/closedAnswerRoutes';
import { lookupRecords } from '../testSupport/healthLookupRecords';
import { lookupAnswer } from '../testSupport/healthLookupScript';

type Write = (app: HealthLookupApp) => Promise<unknown>;
const changed = () =>
  screen.queryByText(t('ragConversation.failureReadRecordDeleted'));
const models = ['apple', 'openai'] as const;

/** Delete a record once the lookup is done and before the answer waits. */
function deleteBeforeWaiting(f: HealthLookupApp, remove: Write) {
  const { db } = f;
  const transaction = db.transaction.bind(db);
  let removed = false;
  db.transaction = async work => {
    if (!removed && f.model.looked()) {
      const { rows } = await db.execute(
        `SELECT 1 FROM conversation_workflow_resumes w JOIN conversation_requests r ON r.id = w.request_id
          WHERE w.checkpoint_id IS NOT NULL AND r.status = 'active'`,
      );
      if (rows.length && !removed) {
        removed = true;
        await remove(f);
      }
    }
    return transaction(work);
  };
  return () => removed;
}

/** The first question stops after its lookup, and the app starts again. */
async function reopened(
  model: SelectableModel,
  topic: keyof typeof lookupRecords,
  run: (f: HealthLookupApp) => Promise<void>,
  more: { found?: Write; during?: Write } = {},
) {
  const f = await healthLookupApp(model, { topic });
  try {
    await lookupRecords[topic].found(f);
    await more.found?.(f);
    const ended = await f.launch();
    const removed = more.during && deleteBeforeWaiting(f, more.during);
    await f.askAndStop(ended);
    if (removed) expect(removed()).toBe(true);
    ended.store.dispose();
    await f.restart();
    const app = await f.launch();
    const view = await f.show(app);
    await run(f);
    await view.unmount();
    app.store.dispose();
  } finally {
    f.close();
  }
}

const outside = {
  ...makeMeasurementObservation('outside', 'body_mass', 80, 'kg'),
  effectiveAt: '2026-08-01T12:00:00.000Z',
  endedAt: '2026-08-01T12:00:00.000Z',
};

test.each(models)(
  'records deleted during the lookup answer that it did not read change nothing with %s',
  model =>
    reopened(
      model,
      'measurements',
      async f => {
        const from = f.bodies.length;
        await waitFor(() => expect(continueButton()).not.toBeNull());
        await act(async () => {
          fireEvent.press(continueButton()!);
        });
        expect(
          await screen.findByText(lookupAnswer, { exact: false }),
        ).toBeTruthy();
        expect(f.sentSince(from)).toHaveLength(1);
        await waitFor(async () =>
          expect(await f.count('conversation_artifacts')).toBe(1),
        );
      },
      {
        async found(f) {
          await f.repository.put('health_observation', outside);
          await lookupRecords.symptoms.found(f);
        },
        async during(f) {
          await f.repository.delete('health_observation', 'outside');
          await lookupRecords.symptoms.deleted(f);
        },
      },
    ),
  60_000,
);

test.each(models)(
  'a read record deleted during the answer leaves no copy, and the question says why with %s',
  model =>
    reopened(
      model,
      'measurements',
      async f => {
        const from = f.bodies.length;
        await waitFor(() => expect(changed()).toBeTruthy());
        expect(continueButton()).toBeNull();
        expect(await f.count('conversation_cold_resumes')).toBe(0);
        expect(f.sentSince(from)).toEqual([]);
      },
      { during: lookupRecords.measurements.deleted },
    ),
  60_000,
);

// A sync tells the open screen about its deletion, so the button goes without a
// tap. A deletion in the store alone leaves it until the tap.
test.each(
  models.flatMap(model =>
    (['measurements', 'activity'] as const).map(
      topic => [model, topic] as const,
    ),
  ),
)(
  'the question says why Continue ended when its read record is deleted with %s (%s)',
  (model, topic) =>
    reopened(model, topic, async f => {
      const from = f.bodies.length;
      await waitFor(() => expect(continueButton()).not.toBeNull());
      await lookupRecords[topic].deleted(f);
      if (topic === 'measurements')
        await act(async () => {
          fireEvent.press(continueButton()!);
        });
      await waitFor(() => expect(changed()).toBeTruthy());
      expect(continueButton()).toBeNull();
      expect(f.sentSince(from)).toEqual([]);
    }),
  60_000,
);
