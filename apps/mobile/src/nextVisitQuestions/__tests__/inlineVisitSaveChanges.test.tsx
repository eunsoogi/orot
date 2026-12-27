import { useState } from 'react';
import { StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { t } from '../../i18n';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { inlineReviewChanges } from '../inlineReviewChanges';
import {
  createInlineVisitReview,
  inlineReviewCommitted,
  inlineReviewMove,
  inlineReviewRemove,
  inlineReviewToggle,
  inlineReviewUpdate,
  type InlineVisitReview,
} from '../inlineVisitReview';
import { questions, theme } from '../testSupport/fixtures';
import type { NextVisitEvidenceReference } from '../types';

type Review = InlineVisitReview<NextVisitEvidenceReference>;

const [first, second] = questions;
const emptyNotes = { caveats: [], localNotices: [] };
/** Two stored questions and one new candidate that is not selected. */
const review = (): Review =>
  createInlineVisitReview(
    'owner',
    [first!, second!],
    [questions[2]!],
    [],
    () => 'new',
  );
const edit = (state: Review, questionText: string) =>
  inlineReviewUpdate(state, 'fixture-1', { questionText });

test.each<[string, (state: Review) => Review, boolean, number]>([
  ['nothing', state => state, false, 0],
  ['a new question', state => inlineReviewToggle(state, 'new'), true, 1],
  [
    'a new question that is deselected again',
    state => inlineReviewToggle(inlineReviewToggle(state, 'new'), 'new'),
    false,
    0,
  ],
  ['an edited question', state => edit(state, '고친 질문일까요?'), true, 1],
  [
    'an edit that is undone',
    state => edit(edit(state, '고친 질문일까요?'), first!.questionText),
    false,
    0,
  ],
  [
    'spaces around the text, which are not stored',
    state => edit(state, ` ${first!.questionText} `),
    false,
    0,
  ],
  [
    'another importance',
    state => inlineReviewUpdate(state, 'fixture-1', { priority: 'important' }),
    true,
    1,
  ],
  ['another order', state => inlineReviewMove(state, 'fixture-2', -1), true, 0],
  [
    'a move past a question that is not selected',
    state => inlineReviewMove(state, 'fixture-2', 1),
    false,
    0,
  ],
  [
    'a deselected question',
    state => inlineReviewToggle(state, 'fixture-1'),
    true,
    0,
  ],
  [
    'a removed question',
    state => inlineReviewRemove(state, 'fixture-1'),
    true,
    0,
  ],
])('a save after %s', (_name, change, changed, count) => {
  expect(inlineReviewChanges(change(review()))).toEqual({ changed, count });
});

test('every change by the person ends the report of the last save', () => {
  const saved = inlineReviewCommitted(
    review(),
    'owner',
    [first!, second!],
    emptyNotes,
  );
  expect(saved.lastSave).toBe('saved');
  for (const change of [
    inlineReviewToggle(saved, 'new'),
    edit(saved, '고친 질문일까요?'),
    inlineReviewMove(saved, 'fixture-1', 1),
    inlineReviewRemove(saved, 'fixture-1'),
  ])
    expect(change).not.toHaveProperty('lastSave');
  // The first question cannot move up, so nothing changed.
  expect(inlineReviewMove(saved, 'fixture-1', -1).lastSave).toBe('saved');
});

async function showCard(initial: Review, cardTheme = theme) {
  function Card() {
    const [state, setState] = useState(initial);
    return (
      <InlineVisitQuestionCard
        {...{ state, onChange: setState, theme: cardTheme }}
        onSave={async () => undefined}
        onOpenSource={() => undefined}
        isSaving={false}
      />
    );
  }
  await render(<Card />);
}

test('questions stored earlier are marked and leave nothing to save', async () => {
  await showCard(review());
  const save = screen.getByTestId('inline-visit-save');
  expect(save).toBeDisabled();
  expect(save).toHaveTextContent(t('visitQuestions.inline.actions.save'));
  const mark = t('visitQuestions.inline.question.origin.saved');
  for (const index of [0, 1])
    expect(
      screen.getByTestId(`inline-visit-select-${index}`),
    ).toHaveAccessibleName(`질문 ${index + 1} 저장 선택, ${mark}`);
  expect(screen.getByTestId('inline-visit-select-2')).toHaveAccessibleName(
    '질문 3 저장 선택',
  );
  expect(screen.queryByTestId('inline-visit-saved-mark-2')).toBeNull();
  // The mark stays while the wording is edited.
  await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));
  expect(screen.getByTestId('inline-visit-saved-mark-0')).toHaveTextContent(
    mark,
  );
});

test.each([
  ['light', false],
  ['dark', true],
] as const)(
  'the mark and the line grow with the text and stay neutral in %s mode',
  async (_mode, isDark) => {
    const modeTheme = createNextVisitQuestionsTheme(isDark);
    await showCard(
      inlineReviewCommitted(review(), 'owner', [first!, second!], emptyNotes),
      modeTheme,
    );
    const mark = within(
      screen.getByTestId('inline-visit-saved-mark-0'),
    ).getByText(t('visitQuestions.inline.question.origin.saved'));
    const line = screen.getByTestId('inline-visit-save-message');
    expect(line).toHaveTextContent(t('nextVisit.review.saved'));
    for (const text of [mark, line]) {
      expect(text.props.allowFontScaling).not.toBe(false);
      expect(text.props.maxFontSizeMultiplier).toBeUndefined();
      expect(text.props.numberOfLines).toBeUndefined();
      const style = StyleSheet.flatten(text.props.style);
      expect(style.color).toBe(modeTheme.colors.textMuted);
      expect(style.height).toBeUndefined();
    }
  },
);
