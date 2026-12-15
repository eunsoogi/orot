import { fireEvent, screen } from '@testing-library/react-native';
import { trackJumpLatestMotion } from './jumpLatestMotion';

// Keep native button props visible; actual UIKit geometry is validated separately.
jest.mock('../../layout/GlassIconButton', () => {
  const { Pressable } = require('react-native');
  return { GlassIconButton: (props: object) => <Pressable {...props} /> };
});
export const props = {
  messages: [{ id: 1, role: 'user' as const, content: 'Synthetic question' }],
  pendingMessage: null,
  error: '',
  onOpenSource: jest.fn(),
  onLinkError: jest.fn(),
};
export const jump = () => screen.queryByTestId('conversation-jump-latest');
export const history = () => screen.getByTestId('rag-conversation-history');
export const scroll = (offset: number, height = 400, contentHeight = 1000) =>
  fireEvent.scroll(history(), {
    nativeEvent: {
      contentOffset: { x: 0, y: offset },
      contentSize: { width: 300, height: contentHeight },
      layoutMeasurement: { width: 300, height },
    },
  });
export const layout = (height: number) =>
  fireEvent(history(), 'layout', {
    nativeEvent: { layout: { height } },
  });
export const end = (y: number) =>
  fireEvent(screen.getByTestId('rag-conversation-message-end'), 'layout', {
    nativeEvent: { layout: { y } },
  });

beforeEach(() => {
  trackJumpLatestMotion(true);
});
afterEach(() => jest.restoreAllMocks());
