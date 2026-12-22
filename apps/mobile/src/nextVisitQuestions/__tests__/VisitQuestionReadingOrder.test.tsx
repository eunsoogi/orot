import { fireEvent, render, screen } from '@testing-library/react-native';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { createInlineVisitReview } from '../inlineVisitReview';
import { questions, theme } from '../testSupport/fixtures';

type HostNode = {
  readonly type: string;
  readonly props: { readonly testID?: string };
  readonly children: readonly (HostNode | string)[] | null;
};

/** Collect test IDs depth first, as the accessibility tree nests them. */
function mountedIds(node: HostNode | string): string[] {
  if (typeof node === 'string') return [];
  return [
    ...(node.props.testID ? [node.props.testID] : []),
    ...(node.children ?? []).flatMap(mountedIds),
  ];
}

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

  const expected = [
    'next-visit-question-text-0',
    'next-visit-question-priority-0',
    'next-visit-question-rationale-0',
    'next-visit-question-details-0',
    'inline-visit-select-0',
    'inline-visit-save',
  ];
  const mounted = mountedIds(screen.toJSON() as unknown as HostNode);
  expect(mounted.filter(id => expected.includes(id))).toEqual(expected);
});
