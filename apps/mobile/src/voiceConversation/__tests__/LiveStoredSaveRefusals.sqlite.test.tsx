import { rowsOf } from '../../../test-support/rowsOf';
import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { screen, waitFor } from '@testing-library/react-native';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import {
  approve,
  liveSaveInterruptions,
  type LiveSaveInterruptions,
} from '../testSupport/liveSaveInterruptions';

const tools = generatedSaveDeclarations.map(({ name }) => name);
type Call = Parameters<Parameters<typeof liveStoredSaveCall>[1]>[0];

const interruptions: LiveSaveInterruptions<Call> = {
  ...liveSaveInterruptions,
  'another session': [
    async call => {
      call.setLease({ id: 'foreign', version: 0 });
      await approve();
    },
    ['not_saved'],
  ],
  'an expired lease': [
    async call => {
      call.setLease({ ...call.original.session, version: 1 });
      await approve();
    },
    ['not_saved'],
  ],
  'another displayed result': [
    async call => {
      call.show([...call.original.messages]);
      await approve();
    },
    ['not_saved'],
  ],
  'a changed original': [
    async call => {
      await call.original.change();
      await approve();
    },
    ['not_saved'],
  ],
};

describe.each(Object.keys(interruptions))('%s', reason => {
  // Each tool finds its own changed original, so that row runs for every tool.
  const rows =
    reason === 'a changed original'
      ? tools
      : rowsOf(Object.keys(interruptions), reason, tools);
  test.each(rows)('leaves nothing saved and claims nothing: %s', async tool => {
    await liveStoredSaveCall(tool, async call => {
      const [interrupt, statuses] = interruptions[reason]!;
      await call.ask('first');
      await call.confirmation();
      await interrupt(call);
      await waitFor(() =>
        expect(call.results()).toEqual(
          statuses.map(status => ({ tool, status })),
        ),
      );
      await waitFor(() =>
        expect(screen.queryByTestId('voice-action-save')).toBeNull(),
      );
      expect(await call.original.saved()).toEqual([]);
    });
  });
});
