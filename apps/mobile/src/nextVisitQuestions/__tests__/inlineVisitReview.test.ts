import { questions } from '../testSupport/fixtures';
import { inlineReviewChanges } from '../inlineReviewChanges';
import type { QuestionListNotes } from '../questionListNotes';
import {
  createInlineVisitReview,
  inlineReviewCommitted,
  inlineReviewMove,
  inlineReviewSelection,
  inlineReviewToggle,
  inlineReviewUpdate,
} from '../inlineVisitReview';

test('keeps saved questions while new candidates are selected, edited and reordered', () => {
  const original = createInlineVisitReview(
    'session-a:turn-a',
    [questions[0]!],
    [questions[1]!, questions[2]!],
    [],
    (() => {
      let i = 0;
      return () => `new-${++i}`;
    })(),
  );
  expect(
    inlineReviewSelection(original)?.questions.map(q => q.identity?.id),
  ).toEqual(['fixture-1']);
  const selected = inlineReviewToggle(original, 'new-1');
  const edited = inlineReviewUpdate(selected, 'new-1', {
    questionText: '가'.repeat(240) + '?',
  });
  const moved = inlineReviewMove(edited, 'new-1', -1);
  expect(
    inlineReviewSelection(moved)?.questions.map(q => q.identity?.id),
  ).toEqual(['new-1', 'fixture-1']);
  expect(inlineReviewSelection(moved)?.questions[0]?.questionText).toBe(
    '가'.repeat(240) + '?',
  );
  expect(inlineReviewSelection(moved)?.expectedSavedQuestions).toEqual([
    { id: 'fixture-1', revision: 'revision-1' },
  ]);
  expect(
    inlineReviewSelection(original)?.questions.map(q => q.identity?.id),
  ).toEqual(['fixture-1']);
});

test('zero selection is a no-op and regenerated candidates cannot overwrite an earlier draft', () => {
  const first = createInlineVisitReview(
    'session-a:turn-a',
    [],
    [questions[0]!],
    [],
    () => 'run-one',
  );
  expect(inlineReviewSelection(first)).toBeNull();
  const edited = inlineReviewUpdate(
    inlineReviewToggle(first, 'run-one'),
    'run-one',
    { questionText: '이전 수정 질문을 확인할까요?' },
  );
  const next = createInlineVisitReview(
    'session-a:turn-a',
    [],
    [questions[0]!],
    [],
    () => 'run-two',
  );
  expect(inlineReviewSelection(edited)?.questions[0]).toMatchObject({
    questionText: '이전 수정 질문을 확인할까요?',
    identity: { id: 'run-one' },
  });
  expect(next.items[0]?.question.identity?.id).toBe('run-two');
  expect(inlineReviewSelection(next)).toBeNull();
});

const committedNotes: QuestionListNotes = {
  caveats: ['incomplete_coverage'],
  localNotices: ['합성 식단 안내'],
};

test('a late save acknowledgement cannot change a different conversation owner', () => {
  const other = createInlineVisitReview(
    'session-b:turn-b',
    [],
    [questions[0]!],
    [],
    () => 'other',
  );
  const saved = [
    {
      ...questions[0]!,
      identity: { id: 'saved', expectedRevision: 'new-revision' },
    },
  ];
  expect(
    inlineReviewCommitted(other, 'session-a:turn-a', saved, committedNotes),
  ).toBe(other);
});

test('only a stored retry can settle pending review memory, even with a refusal', () => {
  const owner = 'owner';
  const saved = [questions[0]!, questions[1]!];
  const initial = createInlineVisitReview(
    owner,
    saved,
    [questions[2]!],
    [],
    () => 'rejected',
  );
  const pending = inlineReviewCommitted(
    initial,
    owner,
    saved,
    committedNotes,
    [],
    'memory_pending',
  );
  const refused = [{ id: 'rejected', reason: 'unsupported_value' }] as const;

  // All selected rows were refused: the actual save response stores nothing.
  const onlyCandidate = inlineReviewToggle(
    inlineReviewToggle(inlineReviewToggle(pending, 'fixture-1'), 'fixture-2'),
    'rejected',
  );
  const noWrite = inlineReviewCommitted(
    onlyCandidate,
    owner,
    [],
    { caveats: [], localNotices: [] },
    refused,
    'saved',
  );
  expect(noWrite.lastSave).toBe('memory_pending');
  expect(noWrite.lastRefusedCount).toBe(1);
  expect(noWrite.savedQuestions).toEqual(pending.savedQuestions);
  expect(noWrite.savedNotes).toEqual(committedNotes);
  expect(noWrite.expectedSavedQuestions).toEqual(
    pending.expectedSavedQuestions,
  );
  const restoreStored = inlineReviewToggle(
    inlineReviewToggle(inlineReviewToggle(noWrite, 'rejected'), 'fixture-1'),
    'fixture-2',
  );
  expect(restoreStored.lastSave).toBe('memory_pending');
  expect(restoreStored).not.toHaveProperty('lastRefusedCount');
  expect(inlineReviewChanges(restoreStored)).toEqual({
    changed: false,
    count: 0,
  });

  // A nonempty partial save can complete the memory but still refuse another candidate.
  const partial = inlineReviewCommitted(
    inlineReviewToggle(pending, 'rejected'),
    owner,
    saved,
    committedNotes,
    refused,
    'saved',
  );
  expect(partial).not.toHaveProperty('lastSave');
  expect(partial.lastRefusedCount).toBe(1);
  expect(partial.savedQuestions).toEqual(pending.savedQuestions);
  const clearRefusal = inlineReviewToggle(partial, 'rejected');
  expect(clearRefusal).not.toHaveProperty('lastSave');
  expect(clearRefusal).not.toHaveProperty('lastRefusedCount');
  expect(inlineReviewChanges(clearRefusal)).toEqual({
    changed: false,
    count: 0,
  });
});
