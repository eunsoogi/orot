// First: it replaces native modules before anything loads them.
import {
  continueButton,
  healthLookupApp,
} from '../testSupport/healthLookupApp';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  selectableModels,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';
import {
  addWeight,
  importRestingHeartRate,
} from '../testSupport/healthLookupRecords';
import { lookupAnswer } from '../testSupport/healthLookupScript';
import { conversationProcess } from '../../../storage/conversationSessionStarts';

/** Reopen the conversation in the same process and over the same open database. */
async function continueInProcess(
  model: SelectableModel,
  addition: 'none' | 'unread' | 'read',
) {
  const f = await healthLookupApp(model, { topic: 'measurements' });
  try {
    const processId = conversationProcess.id;
    const database = f.db;
    await addWeight('original')(f);
    const ended = await f.launch();
    await f.askAndStop(ended);
    const from = f.bodies.length;
    expect(await f.ready(ended)).toBe(true);
    ended.store.dispose();
    if (addition !== 'none') {
      await (
        addition === 'unread'
          ? importRestingHeartRate('unread', 11, 60)
          : addWeight('added')
      )(f);
    }
    expect(await f.count('conversation_tool_periods')).toBe(1);

    // Do not call restart(): the SQLite connection and app process identity remain.
    const app = await f.launch();
    expect(conversationProcess.id).toBe(processId);
    expect(f.db).toBe(database);
    const view = await f.show(app);
    try {
      expect(await f.ready(app)).toBe(addition !== 'read');
      if (addition === 'read') expect(continueButton()).toBeNull();
      else await waitFor(() => expect(continueButton()).not.toBeNull());
      // Adding records and reopening never itself sends another model request.
      expect(f.sentSince(from)).toEqual([]);
      if (continueButton()) await fireEvent.press(continueButton()!);
      if (addition === 'read') {
        expect(await f.ready(app)).toBe(false);
        const { rows } = await f.db.execute(
          'SELECT status FROM conversation_requests',
        );
        expect(rows.map(row => row.status)).toEqual(['interrupted']);
        expect(screen.queryByText(lookupAnswer, { exact: false })).toBeNull();
      } else {
        expect(
          await screen.findByText(lookupAnswer, { exact: false }),
        ).toBeTruthy();
      }
      return f.sentSince(from);
    } finally {
      await view.unmount();
      app.store.dispose();
    }
  } finally {
    f.close();
  }
}

test.each(selectableModels)(
  'Continue in the same process checks added records with %s',
  async model => {
    const usual = await continueInProcess(model, 'none');
    expect(usual).toHaveLength(1);
    expect(await continueInProcess(model, 'unread')).toEqual(usual);
    expect(await continueInProcess(model, 'read')).toEqual([]);
  },
  60_000,
);
