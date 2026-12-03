import { fireEvent, render, screen } from '@testing-library/react-native';
import { LiveVoiceStatusSpeechEntry } from '../e2e/liveVoiceStatusSpeechEntry';
import { selectEntryRoute } from '../e2e/selectEntryRoute';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('the opt-in Live speech fixture supplies the real listening labels and can dismiss the modal', async () => {
  expect(selectEntryRoute({})).toBe('storage');
  expect(selectEntryRoute({ OROT_E2E_PROBE: 'live-voice-status-speech' })).toBe(
    'live-voice-status-speech',
  );
  const view = await render(<LiveVoiceStatusSpeechEntry />);
  expect(screen.getByRole('header', { name: '합성 도우미' })).toBeVisible();
  expect(screen.getByTestId('voice-call-status')).toHaveTextContent(
    '듣고 있어요. 잠시 멈추면 답변을 준비해요.',
  );
  expect(screen.getByRole('button', { name: '마이크 끄기' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: '음성 대화 종료' }));
  expect(screen.queryByTestId('voice-call-status')).toBeNull();
  await view.unmount();
});
