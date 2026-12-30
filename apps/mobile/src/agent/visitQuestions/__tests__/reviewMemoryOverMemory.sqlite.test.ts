import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { pairRows } from '../../../../test-support/pairRows';
import {
  deleteMemory,
  launch,
} from '../../../storage/testSupport/deletedMemoryText';
import { ensureStatementMemoryJobs } from '../../../storage/userStatementMemoryJobs';
import { asBefore } from '../../../storage/testSupport/earlierMemoryBuild';
import {
  citedMemories,
  links,
  saveQuestionOver,
  type CitedMemory,
} from '../testSupport/questionOverMemory';
import type { Results } from '../testSupport/refusedReferences';
import { withReviewOverResults } from '../testSupport/reviewOverResults';
import type { ReviewMemoryScene } from '../testSupport/reviewMemoryScene';

/** Which questions of the visit AI reads. */
const read = async (s: ReviewMemoryScene) => (await s.aiReads()).key;
const upgrade = async (
  s: ReviewMemoryScene,
  change?: () => Promise<unknown>,
) => {
  await asBefore(s.database);
  await change?.();
  await launch(s.database);
};
const saveAgain = async (s: ReviewMemoryScene) => s.save(await s.reopen());

const kinds = Object.keys(citedMemories) as CitedMemory[];
const steps = { 'an upgrade': upgrade, 'another save': saveAgain };
test.each(
  pairRows(
    Object.entries(steps),
    kinds.flatMap(kind => links.map(link => [kind, link] as const)),
  ).map(([[name, step], [kind, link]]) => [name, kind, link, step] as const),
)(
  'after %s, a question over %s, named %s, stays with AI',
  (_name, kind, link, step) =>
    withReviewOverResults(async (s, f) => {
      await saveQuestionOver(s, f, kind, link);
      expect(await read(s)).toEqual(['v0,v2']);
      await step(s);
      expect(await read(s)).toEqual(['v0,v2']);
    }),
);

const hide = (_s: ReviewMemoryScene, f: Results) =>
  f.storage.hideSession('selected', 0);
const forget = async (s: ReviewMemoryScene, _f: Results, id: string) => {
  await ensureStatementMemoryJobs(s.database);
  expect(await deleteMemory(s.database, id)).toBe(true);
};
const removeRecord = (s: ReviewMemoryScene) =>
  s.database.execute('DELETE FROM health_observations WHERE id = ?', [
    s.observation.id,
  ]);
const losses = [
  ...kinds.map(kind => ['the memory', kind, 'now', forget] as const),
  ...kinds.map(
    kind => ['the memory', kind, 'in its generation', forget] as const,
  ),
  ...links.map(
    link =>
      ['the conversation', 'a statement of the person', link, hide] as const,
  ),
  ...links.map(
    link =>
      ['the conversation', 'a review over an AI answer', link, hide] as const,
  ),
  ['the conversation', 'a photo itself', 'nowhere', hide] as const,
  ...kinds.flatMap(kind =>
    links.map(
      link => ['a record cited with it', kind, link, removeRecord] as const,
    ),
  ),
];
test.each(losses)(
  'without %s: a question over %s, named %s, leaves AI',
  (_name, kind, link, lose) =>
    withReviewOverResults(async (s, f) => {
      const cited = await saveQuestionOver(s, f, kind, link, [
        s.observation.id,
      ]);
      expect(await read(s)).toEqual(['v0,v2']);
      await upgrade(s, () => Promise.resolve(lose(s, f, cited)));
      expect(await read(s)).toEqual([]);
      await saveAgain(s);
      expect(await read(s)).toEqual(['v0']);
    }),
);
