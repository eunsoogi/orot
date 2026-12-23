import {
  questionAndAnswer,
  saves,
  shown,
  spoken,
  withCall,
  type Call,
} from '../testSupport/spokenAnswerCall';
import { screen, waitFor } from '@testing-library/react-native';
import {
  approve,
  liveSaveInterruptions,
  type LiveSaveInterruptions,
} from '../testSupport/liveSaveInterruptions';

/** An answer heard on the call depends on its conversation, not on what that
 * conversation displays or stores as an answer. */
const interruptions: LiveSaveInterruptions<Call> = {
  ...liveSaveInterruptions,
  'a deleted conversation': [
    async call => {
      await call.original.storage.deleteSession(call.original.session.id);
      await approve();
    },
    ['unknown'],
  ],
  'an expired conversation version': [
    async call => {
      await call.original.expireSession();
      await approve();
    },
    ['unknown'],
  ],
};

test.each(Object.keys(interruptions))(
  'an answer heard on the call is not saved and not claimed: %s',
  reason =>
    withCall(async (call, captions) => {
      const [interrupt, statuses] = interruptions[reason]!;
      await questionAndAnswer(captions);
      await call.ask('first');
      await shown(spoken);
      await interrupt(call);
      await saves(call, ...statuses);
      await waitFor(() =>
        expect(screen.queryByTestId('voice-action-save')).toBeNull(),
      );
      expect(await call.original.saved()).toEqual([]);
    }),
);
