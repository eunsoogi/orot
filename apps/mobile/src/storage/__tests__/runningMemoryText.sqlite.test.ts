import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { secret, type State } from '../testSupport/deletedMemoryText';
import { timeLimit } from '../testSupport/deletionPositions';
import { shownText, watched } from '../testSupport/endedRequestText';
import { textLeftByDeletionAt } from '../testSupport/lateMemoryWrites';

/** A new question in another conversation, answered from start to end. */
async function newRequest(database: SqlDatabase) {
  const found: string[] = [];
  const sent: string[] = [];
  const outcome = await answerFromMemory('answer', {
    reads: 'everything found',
    owner: { requestId: 'new', sessionId: 'other', sessionVersion: 0 },
    sent,
  })(
    watched(database, rows => {
      if (JSON.stringify(rows).includes(secret))
        found.push('read by a new request');
    }),
    () => {},
  );
  if (outcome !== 'result' || !sent.length) found.push(`new: ${outcome}`);
  if (sent.join().includes(secret)) found.push('sent by a new request');
  return found;
}

/** The text can stay in the work of an answer that read the memory, until that
 * answer ends. It is of no use to anything else. The sweep also checks the ends
 * and a new start. `deletionDuringAnswer` and `lateInstructionWrite` check them
 * for the other states. */
test.each<State>(['built on a deleted record', 'built on an existing record'])(
  'no other request and no screen gets the text while an answer runs: %s',
  async state => {
    let times = 0;
    const swept = await textLeftByDeletionAt(
      state,
      answerFromMemory('answer'),
      {
        meanwhile: async database => {
          times += 1;
          return [
            ...(await shownText(database)),
            ...(await newRequest(database)),
          ];
        },
      },
    );
    expect(swept).toMatchObject({ outcome: 'result', left: [], written: [] });
    expect(swept.deletions).toBeGreaterThan(50);
    expect(times).toBeGreaterThan(40);
  },
  timeLimit(240_000),
);
