// First: it replaces native modules before anything loads them.
import {
  continueButton,
  healthLookupApp,
  type HealthLookupApp,
} from './healthLookupApp';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { installedToolPeriodInserts } from '../../../storage/testSupport/earlierToolPeriodInserts';
import { selectableModels, type SelectableModel } from './closedAnswerRoutes';
import { lookupAnswer, type Lookup } from './healthLookupScript';

type Write = (app: HealthLookupApp) => Promise<unknown>;

/** What Continue sends after an app restart, for a question that was stopped
 * after its lookup. The answer must appear and be saved. */
async function continued(
  model: SelectableModel,
  input: { lookup: Lookup; found: Write },
  more: { change?: Write; earlierBuild?: boolean; ended?: true } = {},
) {
  const f = await healthLookupApp(model, input.lookup);
  try {
    await input.found(f);
    const ended = await f.launch();
    await f.askAndStop(ended);
    ended.store.dispose();
    await f.restart(more.earlierBuild);
    await more.change?.(f);

    const app = await f.launch();
    const view = await f.show(app);
    const from = f.bodies.length;
    if (more.ended) {
      // The question stays on screen and another one can be asked.
      expect(await f.ready(app)).toBe(false);
      expect(continueButton()).toBeNull();
      expect(await f.count('conversation_cold_resumes')).toBe(0);
      expect(
        (
          await f.db.execute(
            'SELECT 1 FROM conversation_operation_journal WHERE input IS NOT NULL OR result IS NOT NULL',
          )
        ).rows,
      ).toEqual([]);
      await view.unmount();
      app.store.dispose();
      return f.sentSince(from);
    }
    await waitFor(() => expect(continueButton()).not.toBeNull());
    if (more.earlierBuild)
      expect(await installedToolPeriodInserts(f.db)).toEqual([]);
    await act(async () => {
      fireEvent.press(continueButton()!);
    });
    expect(
      await screen.findByText(lookupAnswer, { exact: false }),
    ).toBeTruthy();
    const sent = f.sentSince(from);
    await waitFor(async () =>
      expect(await f.count('conversation_artifacts')).toBe(1),
    );
    await view.unmount();
    app.store.dispose();
    return sent;
  } finally {
    f.close();
  }
}

/** Continue answers from what the lookup had read when records were added or
 * edited meanwhile, or when one that it did not read was deleted. */
export function continuesAfterRecordChange(input: {
  lookup: Lookup;
  found: Write;
  changes: Readonly<Record<string, Write>>;
  models?: readonly SelectableModel[];
}) {
  test.each(input.models ?? selectableModels)(
    `Continue answers from the saved ${input.lookup.topic} lookup with %s`,
    async model => {
      const usual = await continued(model, input);
      expect(usual).toHaveLength(1);
      for (const change of Object.values(input.changes)) {
        expect(await continued(model, input, { change })).toEqual(usual);
      }
      const [change] = Object.values(input.changes);
      expect(
        await continued(model, input, { change, earlierBuild: true }),
      ).toEqual(usual);
    },
    60_000,
  );
}

/** The person deleted a record that the stopped question had read. Its stored
 * work goes with the record, so nothing is sent. */
export function endsAfterReadRecordDeleted(input: {
  lookup: Lookup;
  found: Write;
  deleted: Write;
  models?: readonly SelectableModel[];
}) {
  test.each(input.models ?? selectableModels)(
    `a deleted ${input.lookup.topic} record ends the stopped question that read it with %s`,
    async model => {
      expect(
        await continued(model, input, { change: input.deleted, ended: true }),
      ).toEqual([]);
    },
    60_000,
  );
}
