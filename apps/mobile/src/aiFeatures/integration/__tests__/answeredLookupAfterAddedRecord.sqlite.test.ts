// First: it replaces native modules before anything loads them.
import {
  healthLookupApp,
  lookupQuestion,
} from '../testSupport/healthLookupApp';
import { act, screen } from '@testing-library/react-native';
import { installEarlierToolPeriodInserts } from '../../../storage/testSupport/earlierToolPeriodInserts';
import {
  selectableModels,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';
import {
  addWeight,
  importRestingHeartRate,
  lookupRecords,
} from '../testSupport/healthLookupRecords';
import {
  lookupAnswer,
  withoutRunNames,
} from '../testSupport/healthLookupScript';

const added = {
  'read by the lookup': lookupRecords.measurements.added,
  'not read by the lookup': importRestingHeartRate('first', 11, 60),
};

/** All that the person and the next request get from the answered turn. */
async function afterAddition(
  model: SelectableModel,
  add: keyof typeof added,
  erased: boolean,
) {
  const f = await healthLookupApp(model, { topic: 'measurements' });
  try {
    await addWeight('first')(f);
    const first = await f.launch();
    await first.ask(lookupQuestion);
    first.store.dispose();
    await f.restart();
    // The earlier build erased the saved call here.
    if (erased) await installEarlierToolPeriodInserts(f.db);
    await added[add](f);
    expect(await f.count('conversation_tool_periods')).toBe(erased ? 0 : 1);

    const app = await f.launch();
    const [session] = (
      await f.db.execute('SELECT session_id FROM conversation_requests')
    ).rows;
    const signal = new AbortController().signal;
    // The restored data now keeps the saved call itself, as it does when no
    // record is added. The screen below shows that nobody sees a difference.
    const restored = (
      await app.options.restoreSession!(String(session!.session_id), signal)
    ).map(turn => ({ ...turn, toolEvents: undefined }));
    const listed = await app.options.listSessions!();
    const view = await f.show(app);
    expect(screen.getByText(lookupAnswer, { exact: false })).toBeTruthy();
    const reopened = view.toJSON();
    const from = f.bodies.length;
    await act(() => app.ask('고마워요. 다음 질문이에요.'));
    const sent = f.sentSince(from);
    await view.unmount();
    app.store.dispose();
    return { restored, listed, reopened, sent };
  } finally {
    f.close();
  }
}
const same = (value: unknown) => withoutRunNames(JSON.stringify(value));

test.each(
  selectableModels.flatMap(model =>
    (Object.keys(added) as (keyof typeof added)[]).map(
      add => [model, add] as const,
    ),
  ),
)(
  'an answer of %s stays as it was after a record %s',
  async (model, add) => {
    const before = await afterAddition(model, add, true);
    expect(before.sent).toHaveLength(1);
    const now = await afterAddition(model, add, false);
    for (const part of ['listed', 'reopened', 'sent', 'restored'] as const)
      expect(same(now[part])).toBe(same(before[part]));
  },
  60_000,
);
