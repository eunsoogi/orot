import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { t } from '../src/i18n';
import { InlineVisitQuestionCard } from '../src/nextVisitQuestions/InlineVisitQuestionCard';
import { createInlineVisitReview } from '../src/nextVisitQuestions/inlineVisitReview';
import {
  questions,
  theme,
} from '../src/nextVisitQuestions/testSupport/fixtures';

// The app's TypeScript project has no Node types; declare only what this Jest test reads.
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};

const nativeTest = (name: string) =>
  readFileSync(`${__dirname}/../ios/OrotUITests/${name}`, 'utf8');

test('the rendered-priority check expects the exact copy the review card paints', () => {
  const expected = /XCTAssertEqual\(rendered.*"([^"]+)"\)/.exec(
    nativeTest('VisitQuestionConsentUITests.swift'),
  )?.[1];
  expect(expected).toBe(
    t('visitQuestions.review.question.priorityStatus', {
      status: t('visitQuestions.review.question.priority.important'),
    }),
  );
});

test('the prepared-question journey follows the controls of the opened candidate card', async () => {
  const listed = /expectedAccessibilityOrder = \[([^\]]+)\]/.exec(
    nativeTest('ConversationVisitPreparationUITests.swift'),
  )?.[1];
  const expected = [...(listed ?? '').matchAll(/"([^"]+)"/g)].map(
    match => match[1]!,
  );
  function Harness() {
    const [state, setState] = useState(() =>
      createInlineVisitReview(
        'native-contract-owner',
        [],
        questions.slice(0, 1),
        [],
        () => 'native-contract-question',
      ),
    );
    return (
      <InlineVisitQuestionCard
        state={state}
        onChange={setState}
        onSave={async () => undefined}
        onOpenSource={() => undefined}
        theme={theme}
        isSaving={false}
      />
    );
  }
  await render(<Harness />);
  // A prepared question starts as a preview; the native journey must open it before looking for its editor.
  expect(screen.queryByTestId('next-visit-question-text-0')).toBeNull();
  expect(screen.queryByTestId('next-visit-question-priority-0')).toBeNull();
  await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
  await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));
  const observed = screen
    .getAllByTestId(new RegExp(`^(?:${expected.join('|')})$`))
    .map(element => element.props.testID);
  expect(expected).toHaveLength(5);
  expect(observed).toEqual(expected);
});
