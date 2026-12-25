import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';

export const savedLine = '검토한 질문을 이 예약에 저장했어요.';
export const pendingLine = '질문은 저장됐지만 검색 반영은 다시 시도해야 해요.';
export const failedLine =
  '질문을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
export const unnumbered = '선택한 질문 저장';
export const numbered = (count: number) => `${unnumbered} (${count})`;

export const button = () => screen.getByTestId('inline-visit-save');
export const select = (index: number) =>
  fireEvent.press(screen.getByTestId(`inline-visit-select-${index}`));
export const settle = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });

export function expectButton(label: string, enabled: boolean) {
  expect(button().props.accessibilityLabel).toBe(label);
  if (enabled) expect(button()).toBeEnabled();
  else expect(button()).toBeDisabled();
}
/** Which questions carry the mark, in the drawn text and in the spoken name. */
export function expectMarks(...saved: readonly boolean[]) {
  saved.forEach((marked, index) => {
    const mark = screen.queryByTestId(`inline-visit-saved-mark-${index}`);
    if (marked) expect(mark).toHaveTextContent('저장된 질문');
    else expect(mark).toBeNull();
    expect(
      screen.getByTestId(`inline-visit-select-${index}`).props
        .accessibilityLabel,
    ).toBe(`질문 ${index + 1} 저장 선택${marked ? ', 저장된 질문' : ''}`);
  });
}
export function expectSaved() {
  const line = screen.getByText(savedLine);
  expect(StyleSheet.flatten(line.props.style).color).toBe(
    theme.colors.textMuted,
  );
  expect(line.props.accessibilityRole).not.toBe('alert');
  expectButton(unnumbered, false);
}

/** Leaves and locks the app and comes back. The conversation card listens to no
 * app phase, while the execution owner still does. */
export async function expectSameThroughPhases(
  emit: ReturnType<typeof installExecutionPhases>,
) {
  const before = JSON.stringify(screen.toJSON());
  for (const event of [
    { kind: 'phase' },
    { kind: 'protectedData', available: false },
    { kind: 'protectedData', available: true },
    { kind: 'foreground' },
  ] as const) {
    await act(async () => emit(event));
    expect(JSON.stringify(screen.toJSON())).toBe(before);
  }
}
