import {
  questionAndAnswer,
  saves,
  withCall,
  type Call,
} from '../testSupport/spokenAnswerCall';
import { act } from '@testing-library/react-native';
import { heldWrite, interruptWrite } from '../testSupport/aroundLiveSaveWrite';
import {
  liveSaveInterruptions,
  type LiveSaveInterruptions,
} from '../testSupport/liveSaveInterruptions';

/** An answer heard on the call depends on its conversation, not on what that
 * conversation displays or stores as an answer. */
const interruptions: LiveSaveInterruptions<Call> = {
  ...liveSaveInterruptions,
  'a deleted conversation': [
    call => call.original.storage.deleteSession(call.original.session.id),
    ['unknown'],
  ],
  'an expired conversation version': [
    call => call.original.expireSession(),
    ['unknown'],
  ],
};

test.each(Object.keys(interruptions))(
  'an answer heard on the call is not saved and not claimed: %s',
  reason =>
    withCall(async (call, captions) => {
      const [interrupt, statuses] = interruptions[reason]!;
      const write = heldWrite();
      const { storage } = call.original;
      storage.saveHeardCallAnswer = interruptWrite(
        storage.saveHeardCallAnswer,
        'before the commit',
        write.hold,
      );
      await questionAndAnswer(captions);
      await call.ask('first');
      await write.started;
      await interrupt(call);
      await act(async () => write.release());
      await saves(call, ...statuses);
      expect(await call.original.saved()).toEqual([]);
    }),
);
