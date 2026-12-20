import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

/** Some cold-round-trip fixtures must exercise the enabled composer owner,
 * rather than press before its archived conversation has finished opening. */
export async function submitOverviewPrompt(
  prompt: string,
  options: { readonly waitForEnabled?: true } = {},
) {
  const send = () => screen.getByTestId('rag-conversation-send');
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  if (options.waitForEnabled) {
    await waitFor(() => expect(send().props.disabled).toBe(false));
    await act(async () => {
      send().props.onComposerPress();
    });
    return;
  }
  await fireEvent(send(), 'composerPress');
}
