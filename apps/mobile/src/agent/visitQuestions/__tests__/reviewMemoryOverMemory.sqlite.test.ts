import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import {
  deleteMemory,
  launch,
} from '../../../storage/testSupport/deletedMemoryText';
import { ensureStatementMemoryJobs } from '../../../storage/userStatementMemoryJobs';
import { visitQuestionRemovalsSettled } from '../../../storage/visitQuestionRemovalLog';
import { providerVisibleAgentMemory } from '../../../memory/providerVisibleMemory';
import { asBefore } from '../../../storage/testSupport/earlierMemoryBuild';
import {
  citedMemories,
  links,
  saveQuestionOver,
  type CitedMemory,
} from '../testSupport/questionOverMemory';
import type { Results } from '../testSupport/refusedReferences';
import { withReviewOverResults } from '../testSupport/reviewOverResults';
import {
  wording,
  type ReviewMemoryScene,
} from '../testSupport/reviewMemoryScene';

/** Which questions of the visit AI reads. */
const read = async (s: ReviewMemoryScene) => (await s.aiReads()).key;
const upgrade = async (
  s: ReviewMemoryScene,
  change?: () => Promise<unknown>,
) => {
  await asBefore(s.database);
  await change?.();
  await launch(s.database);
  // This fixture reopens only after the legacy commit and its announced
  // question removals have settled; a concurrent reader is tested separately.
  await visitQuestionRemovalsSettled();
};
const saveAgain = async (s: ReviewMemoryScene) => s.save(await s.reopen());

const kinds = Object.keys(citedMemories) as CitedMemory[];
const steps = { 'an upgrade': upgrade, 'another save': saveAgain };
test.each(
  Object.entries(steps).flatMap(([name, step]) =>
    kinds.flatMap(kind => links.map(link => [name, kind, link, step] as const)),
  ),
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

const removeConversation = (_s: ReviewMemoryScene, f: Results) =>
  f.storage.removeOwnedSession('selected', 0);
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
      [
        'the conversation',
        'a statement of the person',
        link,
        removeConversation,
      ] as const,
  ),
  ...links.map(
    link =>
      [
        'the conversation',
        'a review over an AI answer',
        link,
        removeConversation,
      ] as const,
  ),
  [
    'the conversation',
    'a photo itself',
    'nowhere',
    removeConversation,
  ] as const,
  ...kinds.flatMap(kind =>
    links.map(
      link => ['a record cited with it', kind, link, removeRecord] as const,
    ),
  ),
];
test.each(losses)(
  'without %s: a question over %s, named %s, leaves AI',
  (removedKind, kind, link, lose) =>
    withReviewOverResults(async (s, f) => {
      const cited = await saveQuestionOver(s, f, kind, link, [
        s.observation.id,
      ]);
      expect(await read(s)).toEqual(['v0,v2']);
      const before = await s.questionRows();
      await upgrade(s, () => Promise.resolve(lose(s, f, cited)));
      if (removedKind === 'the conversation')
        expect(await s.questionRows()).toEqual(before);
      expect(await read(s)).toEqual([]);
      await saveAgain(s);
      expect(await read(s)).toEqual(['v0']);
    }),
);

/** Editing a record of a cited period withdraws the earlier memories, not the
 * unaffected saved question. Earlier builds may have no explicit memory link. */
test.each(links)(
  'saving again after a cited health period changes keeps the unaffected question (%s)',
  link =>
    withReviewOverResults(async (s, f) => {
      const cited = await saveQuestionOver(
        s,
        f,
        'a review over a health period',
        link,
      );
      const originalQuestions = await s.questionRows();
      const earlier = await s.stored();
      const review = earlier.find(row => row.text.includes(wording(2)));
      expect(review).toBeDefined();
      expect(await read(s)).toEqual(['v0,v2']);
      const visible = providerVisibleAgentMemory(s.memory);
      expect(await visible.getById(cited)).not.toBeNull();

      await s.records.put('health_observation', {
        ...s.observation,
        value: { kind: 'quantity', amount: 99, unit: 'count/min' },
      });
      expect(await read(s)).toEqual([]);
      expect(await visible.getById(cited)).toBeNull();
      expect(await visible.getById(review!.id)).toBeNull();

      const after = await saveAgain(s);
      expect(after.memoryStatus).toBe('saved');
      expect(await read(s)).toEqual(['v0']);
      expect(await s.questionRows()).toEqual(originalQuestions);
      expect(await visible.getById(cited)).toBeNull();
      expect(await visible.getById(review!.id)).toBeNull();
      const stored = await s.stored();
      expect(stored).toEqual(expect.arrayContaining(earlier));
      expect(
        stored.some(
          row =>
            row.text.includes(wording(0)) &&
            !row.text.includes(wording(2)) &&
            !earlier.some(prior => prior.id === row.id),
        ),
      ).toBe(true);
    }),
);

test('a legacy question keeps its inherited period after an unchanged record sync', () =>
  withReviewOverResults(async (s, f) => {
    const cited = await saveQuestionOver(
      s,
      f,
      'a review over a health period',
      'nowhere',
    );
    const originalQuestions = await s.questionRows();
    const visible = providerVisibleAgentMemory(s.memory);
    expect(await read(s)).toEqual(['v0,v2']);
    await s.records.put('health_observation', {
      ...s.observation,
      ingestedAt: '2026-10-08T00:00:00Z',
    });
    expect(await visible.getById(cited)).not.toBeNull();
    const after = await saveAgain(s);
    expect(after.memoryStatus).toBe('saved');
    expect(await read(s)).toEqual(['v0,v2']);
    expect(await s.questionRows()).toEqual(originalQuestions);
  }));
