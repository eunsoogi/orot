import { fireEvent, screen } from '@testing-library/react-native';

export async function submitOverviewPrompt(prompt: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}
