import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import { ConversationMessage } from '../ConversationMessage';
import type { DisplayMessage } from '../conversationDisplayMessage';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';

const owner = Object.assign(() => true, {
  route: { isCurrent: () => true, subscribe: () => () => {} },
});
const content = (message: DisplayMessage) => (
  <DailyReportSourceSheetScopeProvider owner={owner}>
    <ConversationMessage
      message={message}
      onOpenSource={() => {}}
      onLinkError={() => {}}
    />
  </DailyReportSourceSheetScopeProvider>
);
const attachedFile = {
  name: 'Synthetic lab results.pdf',
  mediaType: 'application/pdf',
  cited: true,
} as const;
const reply: DisplayMessage = {
  id: 3,
  role: 'assistant',
  content: 'Synthetic answer.',
  restoredHistory: true,
  attachedFile,
};

test('a reloaded turn names its file, and its source says the text cannot be shown', async () => {
  const app = mockDirectPhotoAppState();
  try {
    const view = await render(
      content({
        ...reply,
        id: 2,
        role: 'user',
        content: 'Synthetic question.',
      }),
    );
    expect(screen.getByLabelText(attachedFile.name)).toBeVisible();
    expect(screen.queryByTestId('conversation-local-file-source')).toBeNull();
    await view.rerender(content(reply));
    await fireEvent.press(
      screen.getByRole('button', { name: attachedFile.name }),
    );
    expect(
      await screen.findByText('이 파일의 본문은 여기에 표시할 수 없어요.'),
    ).toBeVisible();
  } finally {
    app.restore();
  }
});

test('a reloaded answer that did not use its file has no source to open', async () => {
  await render(
    content({ ...reply, attachedFile: { ...attachedFile, cited: false } }),
  );
  expect(screen.queryByTestId('conversation-local-file-source')).toBeNull();
});
