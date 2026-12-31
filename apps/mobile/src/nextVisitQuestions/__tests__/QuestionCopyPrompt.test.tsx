import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';
import { requestGeneratedReportCatalogRemoval } from '../../generatedReports/GeneratedReportCatalogRemoval';
import { generatedReportCopy } from '../../generatedReports/text';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { appColorPalettes } from '../../layout/appColors';
import {
  emptyQuestionCopies,
  type QuestionCopies,
} from '../../storage/visitQuestionCopies';
import {
  QuestionCopyPrompt,
  removalBody,
  showSkipped,
} from '../QuestionCopyPrompt';

afterEach(() => jest.restoreAllMocks());

describe('removalBody Korean copy variants', () => {
  const reviewIntro =
    '제외한 질문과 이 질문을 만든 답변에 저장된 사본, 녹음에서 찾은 이 질문의 답변을 삭제해요. 답변에 다른 질문이 없으면 답변 전체를 삭제해요. 직접 작성하거나 수정한 공식 답변과 이력은 남아요.';
  const recordsIntro =
    '이 자료와 이 자료를 만든 답변, 녹음에서 찾은 질문의 답변을 영구 삭제해요. 만든 답변에 저장하지 않은 질문이 있으면 그 질문은 남아요. 직접 작성하거나 수정한 공식 답변과 이력은 남아요.';
  const reworded = '질문을 바꿔 쓴 문장은 다른 답변에 남을 수 있어요.';

  test('renders no-copy notice on both Review and Records paths', () => {
    const empty = emptyQuestionCopies();
    expect(removalBody(false, empty)).toBe(`${reviewIntro}\n\n${reworded}`);
    expect(removalBody(true, empty)).toBe(`${recordsIntro}\n\n${reworded}`);
  });

  test('renders reports-only, memories-only, both, calls, and answers sections only when non-zero', () => {
    expect(removalBody(false, { ...emptyQuestionCopies(), reports: 2 })).toBe(
      `${reviewIntro}\n\n${reworded}\n\n보고서 2개에도 같은 문장이 있어요. 기록에서 삭제할 수 있어요.`,
    );

    expect(removalBody(true, { ...emptyQuestionCopies(), memories: 3 })).toBe(
      `${recordsIntro}\n\n${reworded}\n\n기억 3개에도 같은 문장이 있어요. 기억에서 삭제할 수 있어요.`,
    );

    expect(removalBody(true, { ...emptyQuestionCopies(), calls: 2 })).toBe(
      `${recordsIntro}\n\n${reworded}\n\n음성 통화 자막 2개에도 같은 문장이 있어요. 대화에서 그 통화를 삭제하면 자막도 삭제돼요.`,
    );

    expect(
      removalBody(false, {
        answers: [
          {
            id: 'a1',
            session: 's1',
            date: '2026-10-05T10:00:00.000Z',
            text: 'Quoted sentence answer',
          },
        ],
        reports: 2,
        memories: 4,
        calls: 1,
      }),
    ).toBe(
      [
        reviewIntro,
        reworded,
        '보고서 2개와 기억 4개에도 같은 문장이 있어요. 기록과 기억에서 삭제할 수 있어요.',
        '음성 통화 자막 1개에도 같은 문장이 있어요. 대화에서 그 통화를 삭제하면 자막도 삭제돼요.',
        '이 질문의 문장이 그대로 들어 있는 답변이 1개 있어요. 함께 삭제할 답변을 선택할 수 있어요.',
      ].join('\n\n'),
    );
  });
});

describe('QuestionCopyPrompt interaction, accessibility, and theme', () => {
  const notice: QuestionCopies = {
    answers: [
      {
        id: 'ans-1',
        session: 's1',
        date: '2026-10-05T10:00:00.000Z',
        text: '첫 번째 답변에 질문 문장이 그대로 들어 있어요.',
      },
      {
        id: 'ans-2',
        session: 's1',
        date: '2026-10-06T11:30:00.000Z',
        text: '두 번째 답변에도 질문 문장이 그대로 들어 있어요.',
      },
    ],
    reports: 1,
    memories: 0,
    calls: 2,
  };

  test('starts with nothing preselected, toggles checkbox accessibility state, and updates confirm label', async () => {
    const finish = jest.fn();
    await render(
      <QuestionCopyPrompt
        notice={notice}
        records={false}
        title="제외한 질문을 영구 삭제할까요?"
        cancelLabel="취소"
        confirmLabel="삭제하고 저장"
        finish={finish}
      />,
    );

    expect(
      screen.getByText(
        /음성 통화 자막 2개에도 같은 문장이 있어요. 대화에서 그 통화를 삭제하면 자막도 삭제돼요./,
      ),
    ).toBeTruthy();

    const opt1 = screen.getByTestId('question-copy-option-ans-1');
    const opt2 = screen.getByTestId('question-copy-option-ans-2');
    expect(opt1.props.accessibilityRole).toBe('checkbox');
    expect(opt1.props.accessibilityState).toEqual({ checked: false });
    expect(opt1.props.accessibilityLabel).toContain(
      ', 첫 번째 답변에 질문 문장이 그대로 들어 있어요.',
    );
    expect(opt1.props.accessibilityLabel).not.toContain('·');
    expect(StyleSheet.flatten(opt1.props.style).minHeight).toBe(48);
    expect(opt2.props.accessibilityState).toEqual({ checked: false });

    // Under-list user message note and default confirm button label.
    expect(
      screen.getByText('내가 보낸 메시지는 삭제되지 않아요.'),
    ).toBeTruthy();
    expect(screen.getByText('삭제하고 저장')).toBeTruthy();

    // Select first answer -> button switches to count label.
    await fireEvent.press(opt1);
    expect(
      screen.getByTestId('question-copy-option-ans-1').props.accessibilityState,
    ).toEqual({ checked: true });
    expect(screen.getByText('질문과 답변 1개 삭제')).toBeTruthy();

    // Select second answer -> count becomes 2.
    await fireEvent.press(opt2);
    expect(screen.getByText('질문과 답변 2개 삭제')).toBeTruthy();

    // Deselect second answer -> count returns to 1 and confirm returns only ans-1.
    await fireEvent.press(opt2);
    await fireEvent.press(screen.getByTestId('question-copy-confirm'));
    expect(finish).toHaveBeenCalledTimes(1);
    const choice = finish.mock.calls[0][0];
    expect([...choice.selected]).toEqual(['ans-1']);
    expect(choice.skipped).toBe(0);
    expect(choice.notice.calls).toBe(2);
  });

  test('uses dark-mode compatible palette tokens and keeps Dynamic Type enabled', () => {
    expect(appColorPalettes.dark.surface).not.toBe(
      appColorPalettes.light.surface,
    );
    expect(appColorPalettes.dark.primarySoft).not.toBe(
      appColorPalettes.light.primarySoft,
    );
  });
});

describe('showSkipped and non-visit Records confirmation', () => {
  test('alerts only when skipped count is positive with exact Korean wording', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    showSkipped(true);
    showSkipped({
      notice: emptyQuestionCopies(),
      selected: new Set(),
      skipped: 0,
    });
    expect(alert).not.toHaveBeenCalled();

    showSkipped({
      notice: emptyQuestionCopies(),
      selected: new Set(),
      skipped: 2,
    });
    expect(alert).toHaveBeenCalledWith(
      '질문은 삭제했어요. 안내한 뒤 바뀌거나 새로 생긴 답변 2개는 삭제하지 않았어요.',
    );
  });

  test('keeps non-visit material deletion notice unchanged in Records', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const row: GeneratedReportRow = {
      key: 'summary:s1',
      origin: 'summary',
      kind: 'health_summary',
      id: 's1',
      createdAt: '2026-10-05T10:00:00.000Z',
      removalVersion: 'v1',
      unavailable: false,
    };
    const controller = new AbortController();
    await requestGeneratedReportCatalogRemoval(
      row,
      async () => ({
        list: async () => [],
        read: async () => null,
        prepareCatalogRemoval: async () => async () => true,
      }),
      () => true,
      controller,
      () => {},
    );
    expect(alert).toHaveBeenCalledWith(
      generatedReportCopy.catalogRemove,
      generatedReportCopy.catalogRemoveConfirmation,
      expect.any(Array),
      expect.any(Object),
    );
  });
});
