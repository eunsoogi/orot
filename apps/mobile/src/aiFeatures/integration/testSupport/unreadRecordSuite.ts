// First: it replaces native modules before anything loads them.
import {
  continueButton,
  healthLookupApp,
  type HealthLookupApp,
} from './healthLookupApp';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { installedToolPeriodInserts } from '../../../storage/testSupport/earlierToolPeriodInserts';
import { selectableModels } from './closedAnswerRoutes';
import { lookupAnswer, type Lookup } from './healthLookupScript';

type Write = (app: HealthLookupApp) => Promise<unknown>;

/** A question stopped after its lookup, and Apple Health or the person then
 * added a record to the period that the lookup does not read. */
export function continuesAfterUnreadRecord(input: {
  lookup: Lookup;
  found: Write;
  added: Write;
}) {
  const continued = async (
    model: (typeof selectableModels)[number],
    more: { added?: Write; earlierBuild?: boolean },
  ) => {
    const f = await healthLookupApp(model, input.lookup);
    try {
      await input.found(f);
      const ended = await f.launch();
      await f.askAndStop(ended);
      ended.store.dispose();
      await f.restart(more.earlierBuild);
      await more.added?.(f);

      const app = await f.launch();
      const view = await f.show(app);
      const from = f.bodies.length;
      await waitFor(() => expect(continueButton()).not.toBeNull());
      expect(await f.count('conversation_tool_periods')).toBe(1);
      if (more.earlierBuild)
        expect(await installedToolPeriodInserts(f.db)).toEqual([]);
      await act(async () => {
        fireEvent.press(continueButton()!);
      });
      expect(
        await screen.findByText(lookupAnswer, { exact: false }),
      ).toBeTruthy();
      const sent = f.sentSince(from);
      await view.unmount();
      app.store.dispose();
      return sent;
    } finally {
      f.close();
    }
  };

  test.each(selectableModels)(
    'Continue answers from the saved lookup with %s',
    async model => {
      const usual = await continued(model, {});
      expect(usual).toHaveLength(1);
      expect(await continued(model, { added: input.added })).toEqual(usual);
      expect(
        await continued(model, { added: input.added, earlierBuild: true }),
      ).toEqual(usual);
    },
    60_000,
  );
}
