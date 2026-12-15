import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { conversationMessageTimestamp } from '../conversationMessageTimestamp';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';

jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));

test('mounted photo submission and answer retain their original instants', async () => {
  const fixture = await directPhotoComposerFixture({
    hold: true,
    withWorkspace: true,
  });
  try {
    await render(fixture.view);
    await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await waitFor(() => expect(fixture.start).toHaveBeenCalled());
    const pending = fixture
      .session()
      .currentDisplayMessages!.find(row => row.role === 'user')!;
    const submittedAt = pending.delivery!.submittedAt;
    expect(
      screen.getByTestId('conversation-message-receipt').props
        .accessibilityLabel,
    ).toContain(conversationMessageTimestamp(submittedAt));
    await act(() => fixture.completePhoto());
    await screen.findByText('합성 이미지 설명');
    const answer = fixture
      .session()
      .currentDisplayMessages!.find(row => row.role === 'assistant')!;
    expect(answer.answerCreatedAt).toBeDefined();
    expect(
      screen.getByTestId('conversation-answer-timestamp').props
        .accessibilityLabel,
    ).toBe(conversationMessageTimestamp(answer.answerCreatedAt!));
    // Stop the response animation before inspecting the retained row.
    await screen.unmount();
    const timeline = await fixture.storage.listTimeline(
      'selected',
      0,
      undefined,
      10,
      true,
    );
    const [saved] = await fixture.storage.readSessionPresentationMany(
      'selected',
      0,
      [timeline.items[0]!.id],
    );
    expect(saved).toMatchObject({
      delivery: { submittedAt },
      answerCreatedAt: answer.answerCreatedAt,
    });
    await expect(
      fixture.storage.conversationPhotoPresence({
        fromInclusive: submittedAt,
        toExclusive: new Date(Date.parse(submittedAt) + 1).toISOString(),
        timeZone: 'UTC',
      }),
    ).resolves.toEqual({
      count: 1,
      unit: 'photos',
      attachmentDates: [submittedAt.slice(0, 10)],
    });
  } finally {
    fixture.close();
  }
});
