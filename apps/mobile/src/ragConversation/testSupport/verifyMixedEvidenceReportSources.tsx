import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ConversationMessage } from '../ConversationMessage';
import type { RagConversationOutcome } from '../outcome';
import { local, paperClaim } from './mixedEvidenceReportFixture';

/** Exercise the same validated passages that the live answer gives the report renderer. */
export async function verifyMixedEvidenceReportSources(
  result: Extract<RagConversationOutcome, { status: 'answer' }>,
) {
  const open = jest.fn();
  await render(
    <ConversationMessage
      message={{
        id: 1,
        role: 'assistant',
        content: result.answer,
        citations: result.citations,
        localClaimPassages: result.localClaimPassages,
      }}
      onOpenSource={open}
      onLinkError={jest.fn()}
    />,
  );
  expect(screen.getAllByRole('header')).toHaveLength(4);
  const report = within(screen.getByTestId('rag-conversation-answer-body'));
  expect(report.getByText(local.content, { exact: false })).toBeTruthy();
  expect(
    report.getByText(paperClaim.resultSpan, { exact: false }),
  ).toBeTruthy();
  expect(report.queryAllByRole('button')).toHaveLength(0);
  const [localSource, literatureSource] = screen.getAllByTestId(
    /^rag-conversation-message-1-citation-/u,
  );
  expect(screen.getAllByRole('button')).toEqual([
    localSource,
    literatureSource,
  ]);
  expect(literatureSource).toBeEnabled();
  await fireEvent.press(localSource!);
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(result.citations[0]);
}
