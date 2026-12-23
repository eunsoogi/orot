import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import { secret } from '../testSupport/deletedMemoryText';
import {
  deleteListedMemory,
  removeSourceOf,
  textLeftByDeletionAt,
} from '../testSupport/lateMemoryWrites';

const state = 'built on an existing record';

/** The source can go between the last check of the evidence and the write of a
 * bound instruction. The memory stays listed, so its text in the saved input is
 * no leak yet. It must go when the person deletes the memory. */
test.each([
  ['answer', 'result'],
  ['pause', 'paused'],
] as const)(
  'the person can still erase all text when the source went during %s',
  async (mode, outcome) => {
    const swept = await textLeftByDeletionAt(
      state,
      answerFromMemory(mode),
      'after the deletion',
      removeSourceOf,
      deleteListedMemory,
    );
    expect(swept).toMatchObject({ outcome, left: [], endless: [] });
    expect(swept.deletions).toBeGreaterThan(50);
  },
  240_000,
);

/** Some of these runs do not end by themselves: a paused workflow repeats its
 * step when the saved context is gone. That is a separate defect, so this test
 * leaves `endless` out and checks what those runs send and store. */
test('an answer that pauses and continues gives the model no memory whose source is gone', async () => {
  let removed = false;
  const sources = { kept: 0, gone: 0 };
  let continuedWithout = 0;
  const swept = await textLeftByDeletionAt(
    state,
    (database, type) => {
      removed = false;
      return answerFromMemory('resume', {
        resuming: () => {
          if (removed) continuedWithout += 1;
        },
        modelInput: input => {
          if (input.includes(secret)) sources[removed ? 'gone' : 'kept'] += 1;
        },
      })(database, type);
    },
    'after the deletion',
    async (database, from) => {
      removed = await removeSourceOf(database, from);
      return removed;
    },
    deleteListedMemory,
  );
  expect(swept).toMatchObject({ outcome: 'result', left: [] });
  // The model does get the memory while its source exists.
  expect(sources.kept).toBeGreaterThan(0);
  expect(sources.gone).toBe(0);
  expect(continuedWithout).toBeGreaterThan(10);
}, 240_000);
