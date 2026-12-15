import { screen } from '@testing-library/react-native';

/** The fallback can be the answer container itself or a nested native Text. */
export function expectExactAnswerBody(answer: string) {
  const body = screen.getByTestId('rag-conversation-answer-body');
  expect(body).toHaveTextContent(answer, {
    exact: true,
    normalizer: text => text,
  });
}
