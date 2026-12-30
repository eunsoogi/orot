import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../../../apps/mobile/src/', import.meta.url));

/** A text joined below an answer. Comparing a text with one adds nothing. */
const joins = /(?<!===\s*)`\$\{[^}]*answer\}(?:\\n)+[^`]|answer\s*\+\s*['"`]\\n|answer\.concat\(/iu;

test('the pattern finds a joined text and ignores a comparison', () => {
  assert.match('answer: `${outcome.answer}\\n\\n${text}`', joins);
  assert.match('answer: `${outcome.answer}\\n\\nMore.`', joins);
  assert.match("answer: outcome.answer + '\\n\\n' + text", joins);
  assert.doesNotMatch('annotated.answer === `${original.answer}\\n\\n${notice}`', joins);
});

// `withAnswerNotice` accepts only listed notices. Any other join would skip the
// list, and the next turn could not tell the notice from a changed answer.
test('only withAnswerNotice puts a text below a Conversation answer', () => {
  const found = ['ragConversation', 'conversationTools', 'aiFeatures/integration'].flatMap(
    (folder) =>
      readdirSync(join(source, folder))
        .filter((name) => /\.tsx?$/u.test(name) && !/\.test\.tsx?$/u.test(name))
        .filter((name) => joins.test(readFileSync(join(source, folder, name), 'utf8')))
        .map((name) => `${folder}/${name}`),
  );
  assert.deepEqual(found, []);
});
