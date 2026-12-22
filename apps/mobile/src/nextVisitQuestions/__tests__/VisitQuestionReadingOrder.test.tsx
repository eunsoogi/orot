import { fireEvent, render, screen } from '@testing-library/react-native';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { createInlineVisitReview } from '../inlineVisitReview';
import { questions, theme } from '../testSupport/fixtures';

type HostNode = {
  readonly type: string;
  readonly props: { readonly testID?: string };
  readonly children: readonly (HostNode | string)[] | null;
};

/** Collect test IDs in mount order, which is what the native container hands to VoiceOver. */
function mountedIds(node: HostNode | string): string[] {
  if (typeof node === 'string') return [];
  return [
    ...(node.props.testID ? [node.props.testID] : []),
    ...(node.children ?? []).flatMap(mountedIds),
  ];
}

function readingOrderHosts(node: HostNode | string): HostNode[] {
  if (typeof node === 'string') return [];
  return [
    ...(node.type === 'OrotReadingOrder' ? [node] : []),
    ...(node.children ?? []).flatMap(readingOrderHosts),
  ];
}

/** VoiceOver must reach the question before its own controls, even when the long editor is off screen. */
test('an open question is read before its controls and Save', async () => {
  let sequence = 0;
  await render(
    <InlineVisitQuestionCard
      state={createInlineVisitReview(
        'reading-order',
        [],
        questions.slice(0, 1),
        [],
        () => `reading-order-${++sequence}`,
      )}
      onChange={jest.fn()}
      onSave={jest.fn()}
      onOpenSource={jest.fn()}
      theme={theme}
      isSaving={false}
    />,
  );
  await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));

  // The native container must own every level that mixes the editor with other controls.
  const [review, card, editor] = readingOrderHosts(
    screen.toJSON() as unknown as HostNode,
  );
  expect(review?.props.testID).toBe('inline-visit-review');
  expect(card?.props.testID).toBe('next-visit-question-0');
  expect(mountedIds(editor!)[0]).toBe('next-visit-question-text-0-field');
  const expected = [
    'next-visit-question-text-0',
    'next-visit-question-priority-0',
    'next-visit-question-rationale-0',
    'next-visit-question-details-0',
    'inline-visit-select-0',
    'inline-visit-save',
  ];
  expect(mountedIds(review!).filter(id => expected.includes(id))).toEqual(
    expected,
  );
});
