import { render } from '@testing-library/react-native';
import { ConversationMessageReceipt } from '../ConversationMessageReceipt';
const submittedAt = '2026-10-01T10:00:00Z';

test('shows time and honest pending status, not a sent/read receipt before provider processing is observed', async () => {
  const screen = await render(
    <ConversationMessageReceipt delivery={{ submittedAt }} pending />,
  );
  expect(screen.queryByText(/전송 중/)).not.toBeNull();
  expect(screen.queryByText(/보냄|읽음/)).toBeNull();
  await screen.rerender(
    <ConversationMessageReceipt delivery={{ submittedAt }} />,
  );
  expect(screen.queryByText(/전송 중|보냄|읽음/)).toBeNull();
  expect(
    screen.getByTestId('conversation-message-receipt').props.accessibilityLabel,
  ).toContain('질문 제출 시각');
});

test('displays observed receipt time with accessible full dates and never backfills old history', async () => {
  const screen = await render(<ConversationMessageReceipt />);
  expect(screen.queryByTestId('conversation-message-receipt')).toBeNull();
  await screen.rerender(
    <ConversationMessageReceipt
      delivery={{
        submittedAt,
        acceptedAt: '2026-10-01T10:01:00Z',
        readAt: '2026-10-01T10:02:00Z',
      }}
    />,
  );
  expect(screen.getByText(/읽음/)).toBeTruthy();
  expect(
    screen.getByTestId('conversation-message-receipt').props.accessibilityHint,
  ).toContain('AI가 응답 처리를 시작한 것을 확인');
  expect(
    screen.getByTestId('conversation-message-receipt').props.accessibilityHint,
  ).toContain('내용을 이해했거나 답변이 완료됐다는 뜻은 아니에요');
});

test('a locally queued choice shows only sending, then existing observations take precedence', async () => {
  const screen = await render(
    <ConversationMessageReceipt localChoicePending />,
  );
  expect(screen.getByText('전송 중')).toBeTruthy();
  expect(screen.queryByText(/보냄|읽음|질문 제출 시각|\d/)).toBeNull();
  expect(
    screen.getByTestId('conversation-message-receipt').props.accessibilityLabel,
  ).toBeUndefined();
  await screen.rerender(
    <ConversationMessageReceipt delivery={{ submittedAt }} pending />,
  );
  expect(screen.queryByText(/전송 중/)).not.toBeNull();
  expect(screen.queryByText(/보냄|읽음/)).toBeNull();
  await screen.rerender(
    <ConversationMessageReceipt
      localChoicePending
      delivery={{ submittedAt, acceptedAt: '2026-10-01T10:01:00Z' }}
    />,
  );
  expect(screen.getByText(/보냄/)).toBeTruthy();
  expect(screen.queryByText(/전송 중|읽음/)).toBeNull();
  await screen.rerender(<ConversationMessageReceipt pending />);
  expect(screen.queryByTestId('conversation-message-receipt')).toBeNull();
  await screen.rerender(<ConversationMessageReceipt />);
  expect(screen.queryByTestId('conversation-message-receipt')).toBeNull();
});

test('keeps the read status without mixing a recent observation time with an older submission date', async () => {
  const now = Date.parse('2026-11-30T10:00:00.000Z');
  const screen = await render(
    <ConversationMessageReceipt
      now={now}
      delivery={{
        submittedAt: '2026-11-29T09:59:00.000Z',
        acceptedAt: '2026-11-30T09:59:00.000Z',
      }}
    />,
  );
  const receipt = screen.getByTestId('conversation-message-receipt');
  expect(receipt.props.accessibilityLabel).toContain('보냄');
  expect(receipt.props.accessibilityLabel).not.toContain('9:59');
});
