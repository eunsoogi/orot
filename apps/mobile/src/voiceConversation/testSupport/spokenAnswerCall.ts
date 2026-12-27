import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { fakeCallCaptions } from './fakeCallCaptions';
import { liveStoredSaveCall } from './liveStoredSaveCall';

export const tool = 'remember-conversation-answer';
export const older = 'Stored synthetic answer';
export const spoken = ' 합성 답변은  이렇게 말했어요.\n두 번째 줄 👩‍⚕️ ';

export type Call = Parameters<Parameters<typeof liveStoredSaveCall>[1]>[0];
export type Captions = ReturnType<typeof fakeCallCaptions>;
export type Events = (captions: Captions, call: Call) => Promise<unknown>;

export const press = (id: 'save' | 'cancel') =>
  fireEvent.press(screen.getByTestId(`voice-action-${id}`));
export const saves = (call: Call, ...statuses: string[]) =>
  waitFor(() =>
    expect(call.results()).toEqual(statuses.map(status => ({ tool, status }))),
  );
/** The exact characters on screen; text queries would trim and join spaces. */
export const shown = async (text: string) => {
  await screen.findByTestId('voice-action-save');
  expect(screen.getAllByText(/\S/u).map(node => node.props.children)).toContain(
    text,
  );
};
export const savedTexts = async ({ original }: Call) =>
  Promise.all(
    (await original.saved()).map(id =>
      original.storage.readSavedConversationAnswer(id, () => true),
    ),
  );
export const withCall = (
  run: (call: Call, captions: Captions) => Promise<void>,
) => liveStoredSaveCall(tool, call => run(call, fakeCallCaptions(call)));

export async function questionAndAnswer(captions: Captions) {
  await captions.user('합성 질문');
  await captions.assistant(spoken);
  await captions.user('방금 답 저장해 줘');
}
