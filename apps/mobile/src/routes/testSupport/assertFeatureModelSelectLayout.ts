import { screen, within } from '@testing-library/react-native';

export function assertFeatureModelSelectLayout(phase: 'idle' | 'pending') {
  for (const id of ['conversation', 'calendar', 'diet', 'voice']) {
    const feature = screen.getByTestId(`feature-model-section-${id}`);
    if (phase === 'idle')
      expect(within(feature).queryByRole('radio')).toBeNull();
    expect(
      within(feature).getAllByTestId(`${id}-feature-model-provider`),
    ).toHaveLength(1);
    expect(
      within(feature).getAllByTestId(`${id}-feature-model-model`),
    ).toHaveLength(1);
  }
  const conversation = within(
    screen.getByTestId('feature-model-section-conversation'),
  );
  expect(conversation.queryByText('이 AI 사용')).toBeNull();
  if (phase === 'idle')
    expect(conversation.queryByTestId('provider-selection-footer')).toBeNull();
  if (phase === 'pending')
    expect(screen.getAllByTestId('provider-selection-confirm')).toHaveLength(1);
  expect(screen.getAllByTestId('voice-feature-model-tool')).toHaveLength(1);
  expect(screen.queryByTestId('openai-voice-pair-form')).toBeNull();
}
