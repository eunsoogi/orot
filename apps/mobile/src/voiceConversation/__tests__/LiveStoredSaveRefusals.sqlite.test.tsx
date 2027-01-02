import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { act, waitFor } from '@testing-library/react-native';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import {
  heldWrite,
  interruptStoredWrite,
} from '../testSupport/aroundLiveSaveWrite';
import {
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
    },
    ['not_saved'],
  ],
  'an expired lease': [
    async call => {
      call.setLease({ ...call.original.session, version: 1 });
    },
    ['not_saved'],
  ],
  'another displayed result': [
    async call => call.show([...call.original.messages]),
    ['not_saved'],
  ],
  'a changed original': [
    async call => {
      await call.original.change();
    },
    ['not_saved'],
  ],
};

describe.each(Object.keys(interruptions))('%s', reason => {
  test.each(tools)(
    'leaves nothing saved and claims nothing: %s',
    async tool => {
      await liveStoredSaveCall(tool, async call => {
        const [interrupt, statuses] = interruptions[reason]!;
        const write = heldWrite();
        interruptStoredWrite(
          call.original.storage,
          tool,
          'before the commit',
          write.hold,
        );
        await call.ask('first');
        await write.started;
        await interrupt(call);
        await act(async () => write.release());
        await waitFor(() =>
          expect(call.results()).toEqual(
            statuses.map(status => ({ tool, status })),
          ),
        );
        expect(await call.original.saved()).toEqual([]);
      });
    },
  );
});
