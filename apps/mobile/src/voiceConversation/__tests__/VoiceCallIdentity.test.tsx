import { render, screen } from '@testing-library/react-native';
import { VoiceCallIdentity } from '../VoiceCallIdentity';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { avatar: 'leaf', name: '저장한 이름' },
  }),
}));

test('shows saved identity without an editable settings action or mockup name', async () => {
  await render(<VoiceCallIdentity />);
  expect(screen.getByRole('header', { name: '저장한 이름' })).toBeTruthy();
  expect(screen.queryByText('Momo')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

test('lets the compact name reach 200% Dynamic Type within two lines', async () => {
  await render(<VoiceCallIdentity compact />);
  const name = screen.getByRole('header', { name: '저장한 이름' });
  expect(name).toHaveProp('maxFontSizeMultiplier', 2);
  expect(name).toHaveProp('numberOfLines', 2);
  expect(name).toHaveProp('ellipsizeMode', 'tail');
  expect(name).toHaveStyle({ fontSize: 20 });
});

test('keeps the full-size name at 34pt with its 1.5x display cap', async () => {
  await render(<VoiceCallIdentity />);
  const name = screen.getByRole('header', { name: '저장한 이름' });
  expect(name).toHaveProp('maxFontSizeMultiplier', 1.5);
  expect(name).toHaveStyle({ fontSize: 34 });
});
