import { fireEvent, screen } from '@testing-library/react-native';

export const choices = ['sleep', 'steps', 'bodyMass'] as const;

export const grid = () => screen.getByTestId('overview-metric-grid');
export const grip = () => screen.getByTestId('overview-widget-drag-sleep');
export const layout = (
  target: ReturnType<typeof grid>,
  width: number,
  height: number,
) =>
  fireEvent(target, 'layout', {
    nativeEvent: { layout: { width, height, x: 0, y: 0 } },
  });
export const pointer = (pageX: number, pageY: number, count = 1) => ({
  nativeEvent: {
    pageX,
    pageY,
    identifier: 1,
    touches: Array.from({ length: count }, () => ({})),
  },
});
