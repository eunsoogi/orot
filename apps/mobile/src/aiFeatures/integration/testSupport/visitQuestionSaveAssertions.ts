import { fireEvent, screen, within } from '@testing-library/react-native';
import type { visitSaveSurfaces } from './visitQuestionSaveSurface';

type Surface = (typeof visitSaveSurfaces)[number];

export const unsupportedLine =
  '근거 기록에 없는 날짜나 수치가 들어 있어요. 기록에 있는 값으로 고쳐 주세요.';
export const countLine = (count: number) =>
  `질문 ${count}개를 저장하지 못했어요. 각 질문의 안내를 확인해 주세요.`;
export const fixFirstLine = '표시된 질문을 고치면 저장할 수 있어요.';
export const screenVisitChanged =
  '진료 일정이 바뀌어 저장하지 못했어요. 최신 일정을 확인해 주세요.';
export const generalRefusal =
  '질문을 저장하지 못했어요. 예약과 근거를 확인하고 다시 시도해 주세요.';

/** The lines that the surface shows under one question. */
export function problemLines(index: number): string[] {
  const group = screen.queryByTestId(`visit-question-problems-${index}`);
  return group
    ? within(group)
        .getAllByText(/./u)
        .map(line => line.props.children as string)
    : [];
}

export const saveButton = (surface: Surface) =>
  surface === 'question screen'
    ? 'next-visit-review-save'
    : 'inline-visit-save';

/** Types into one field of a question. The cards open their editor first. */
export async function typeInto(
  field: 'text' | 'rationale',
  index: number,
  value: string,
) {
  const input = `next-visit-question-${field}-${index}`;
  if (!screen.queryByTestId(input))
    await fireEvent.press(
      screen.getByTestId(`next-visit-question-details-${index}`),
    );
  await fireEvent.changeText(screen.getByTestId(input), value);
}
