import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import {
  questionAndAnswer,
  savedTexts,
  shown,
  spoken,
  withCall,
} from '../testSupport/spokenAnswerCall';
import { act, screen, waitFor } from '@testing-library/react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import {
  interruptStoredWrite,
  interruptTransaction,
  interruptWrite,
  type WriteMoment,
} from '../testSupport/aroundLiveSaveWrite';
import { approve, press } from '../testSupport/liveSaveInterruptions';
import { cancelFakeLiveChallenge } from '../testSupport/muteAndResumeLiveCall';

const tool = ids.currentStatement;
const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const request = `${statement} 이거 기억해 줘`;
const moments: WriteMoment[] = ['before the commit', 'after the commit'];
type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];

const interruptions: Record<string, (call: Call) => Promise<unknown>> = {
  'native cancels': call =>
    act(async () => cancelFakeLiveChallenge(call.callId, 'first')),
  // Mute stops the save here before native reports its own cancellation.
  'the user mutes': async call => {
    await press('voice-call-mute');
    await act(async () => cancelFakeLiveChallenge(call.callId, 'first'));
  },
};

async function askToSave(call: Call, challenge = 'first') {
  await call.say(request);
  await call.ask(tool, { statement }, challenge);
  await call.confirmation(statement);
}

test.each(Object.keys(interruptions))(
  'an open confirmation is reported as not saved and starts over: %s',
  async name => {
    await liveSpokenSaveCall(async call => {
      await askToSave(call);
      await interruptions[name]!(call);
      await waitFor(() =>
        expect(call.reports()).toEqual([['first', 'not_saved']]),
      );
      expect(screen.queryByTestId('voice-action-save')).toBeNull();
      expect(call.results()).toEqual([]);
      expect(await call.saved()).toEqual([]);
      if (name === 'the user mutes') return;
      // The model may ask again, and only a new approval stores the words.
      await askToSave(call, 'second');
      expect(await call.saved()).toEqual([]);
      await approve();
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool, status: 'saved' }]),
      );
      expect(await call.saved()).toHaveLength(1);
      expect(call.reports()).toHaveLength(1);
    });
  },
);

test.each(moments)(
  'words interrupted right %s are reported as they were left',
  async moment => {
    await liveSpokenSaveCall(async call => {
      call.interruptNextWrite(write =>
        interruptWrite(write, moment, () =>
          cancelFakeLiveChallenge(call.callId, 'first'),
        ),
      );
      await askToSave(call);
      await approve();
      const stored = moment === 'after the commit';
      await waitFor(() =>
        expect(call.reports()).toEqual([
          ['first', stored ? 'saved' : 'not_saved'],
        ]),
      );
      expect(await call.saved()).toHaveLength(stored ? 1 : 0);
      expect(call.results()).toEqual([]);
    });
  },
);

test.each(moments)(
  'an answer interrupted right %s is reported as it was left',
  async moment => {
    await withCall(async (call, captions) => {
      const { storage } = call.original;
      const write = storage.saveHeardCallAnswer;
      storage.saveHeardCallAnswer = interruptWrite(write, moment, () =>
        cancelFakeLiveChallenge(call.callId, 'first'),
      );
      await questionAndAnswer(captions);
      await call.ask('first');
      await shown(spoken);
      await approve();
      const stored = moment === 'after the commit';
      await waitFor(() =>
        expect(call.reports()).toEqual([
          ['first', stored ? 'saved' : 'not_saved'],
        ]),
      );
      expect(await savedTexts(call)).toEqual(stored ? [spoken] : []);
      expect(call.results()).toEqual([]);
    });
  },
);

describe.each(moments)('a stored original interrupted right %s', moment => {
  test.each(generatedSaveDeclarations.map(({ name }) => name))(
    'is reported as it was left: %s',
    async name => {
      await liveStoredSaveCall(name, async call => {
        interruptStoredWrite(call.original.storage, name, moment, () =>
          cancelFakeLiveChallenge(call.callId, 'first'),
        );
        await call.ask('first');
        await call.confirmation();
        await approve();
        const stored = moment === 'after the commit';
        await waitFor(() =>
          expect(call.reports()).toEqual([
            ['first', stored ? 'saved' : 'not_saved'],
          ]),
        );
        expect(await call.original.saved()).toHaveLength(stored ? 1 : 0);
        expect(call.results()).toEqual([]);
      });
    },
  );
});

// The writer refuses these before its commit, so the app knows the outcome.
test.each([
  'INSERT INTO saved_conversation_answer_refs',
  'INSERT INTO saved_conversation_answer_terminal_receipts',
])(
  'a stored answer interrupted inside its transaction can be saved again: %s',
  async statementText => {
    await liveStoredSaveCall(ids.answer, async call => {
      const interrupt = jest.fn(() =>
        cancelFakeLiveChallenge(call.callId, 'first'),
      );
      interruptTransaction(call.original.connection, statementText, interrupt);
      await call.ask('first');
      await call.confirmation();
      await approve();
      await waitFor(() => expect(call.reports()).toHaveLength(1));
      expect(interrupt).toHaveBeenCalledTimes(1);
      expect(call.reports()).toEqual([['first', 'not_saved']]);
      expect(await call.original.saved()).toEqual([]);
      expect(call.results()).toEqual([]);
      // The same call may ask again, and only a new approval stores it.
      await call.ask('second');
      await call.confirmation();
      await approve();
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool: ids.answer, status: 'saved' }]),
      );
      expect(await call.original.saved()).toHaveLength(1);
      expect(call.reports()).toHaveLength(1);
    });
  },
);

test('a save that never started is reported as not saved', async () => {
  await liveSpokenSaveCall(async call => {
    await call.say(request);
    // The app refuses arguments it did not declare, so nothing runs.
    await call.ask(tool, { statement, extra: 'synthetic' }, 'first');
    expect(call.reports()).toEqual([]);
    await act(async () => cancelFakeLiveChallenge(call.callId, 'first'));
    expect(call.reports()).toEqual([['first', 'not_saved']]);
    expect(call.writes).toEqual([]);
  });
});

test('a write without a receipt is the only one reported as unknown', async () => {
  await liveSpokenSaveCall(async call => {
    call.interruptNextWrite(write => async (...input) => {
      await write(...input);
      cancelFakeLiveChallenge(call.callId, 'first');
      throw new Error('Synthetic loss after the commit');
    });
    await askToSave(call);
    await approve();
    await waitFor(() => expect(call.reports()).toEqual([['first', 'unknown']]));
  });
});

// The commit and the cancellation race at every early point of the save.
test.each([0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144])(
  'exactly one answer matches the store when native cancels %i turns after the approval',
  async turns => {
    await liveSpokenSaveCall(async call => {
      await askToSave(call);
      await act(async () => {
        const approved = approve();
        for (let turn = 0; turn < turns; turn++) await Promise.resolve();
        cancelFakeLiveChallenge(call.callId, 'first');
        await approved;
      });
      const answers = () => [
        ...call.results().map(value => (value as { status: string }).status),
        ...call.reports().map(([, status]) => status),
      ];
      await waitFor(() => expect(answers()).toHaveLength(1));
      const stored = (await call.saved()).length;
      expect(answers()).toEqual([stored ? 'saved' : 'not_saved']);
    });
  },
);
