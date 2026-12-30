import '../../../test-support/mocks/conversationExecution';
import { answerFromMemory } from '../testSupport/answerFromMemory';
import {
  deleteMemory,
  secret,
  states,
  tablesWithText,
  withdraw,
  type State,
} from '../testSupport/deletedMemoryText';
import {
  placesWithText,
  textAfterLaunch,
  textAtEnd,
} from '../testSupport/endedRequestText';
import { withSavedMemory } from '../testSupport/savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};

/** A question on the screen belongs to a running request, so its work can hold
 * the text until the person answers. A granted answer goes on with what it
 * read; nothing is written about the memory after its deletion. */
test.each(
  (Object.keys(states) as State[]).flatMap(state =>
    (['authorized', 'renewal_required'] as const).map(
      answer => [state, answer] as const,
    ),
  ),
)(
  'a question answered after the deletion writes no text: %s, %s',
  (state, answer) =>
    withSavedMemory(state, ({ file, open }) =>
      open('seed', async database => {
        const sent: string[] = [];
        let places: string[] | undefined;
        await answerFromMemory('answer', {
          sent,
          decide: async () => {
            if (places) return answer;
            await withdraw(database, state);
            expect(await deleteMemory(database)).toBe(true);
            places = await placesWithText(database);
            copyFileSync(file('seed'), file('killed'));
            copyFileSync(file('seed'), file('stopped'));
            return answer;
          },
        })(database, () => {});
        expect(places).toBeDefined();
        if (answer === 'authorized') expect(sent.join()).toContain(secret);
        else expect(sent).toEqual([]);
        for (const place of await placesWithText(database))
          expect(places).toContain(place);
        if ((await tablesWithText(database)).length)
          expect(await textAtEnd(database, 'failed')).toEqual([]);
        expect(await open('stopped', db => textAtEnd(db, 'stopped'))).toEqual(
          [],
        );
        expect(await open('killed', textAfterLaunch)).toEqual([]);
      }),
    ),
  60_000,
);
