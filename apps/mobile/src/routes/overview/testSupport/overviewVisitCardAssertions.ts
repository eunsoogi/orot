import { screen, within } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { StyleSheet } from 'react-native';

const testID = 'overview-artifact-visit-questions';
const card = () => within(screen.getByTestId(testID));

/** Assert the saved and editable versions occupy the same accessible card. */
export const visitCard = {
  card,
  async saved(text: string) {
    await screen.findByText(text);
    const preview = within(
      card().getByTestId('overview-saved-visit-questions'),
    );
    expect(preview.getByText(text)).toBeVisible();
    expect(
      StyleSheet.flatten(preview.getByText(text).props.style).fontWeight,
    ).toBe('700');
    expect(
      preview.getAllByTestId('overview-visit-question-bullet', {
        includeHiddenElements: true,
      }),
    ).not.toHaveLength(0);
    expect(
      preview.queryByText(t('visitDayQuestions.currentQuestions')),
    ).toBeNull();
    expect(
      preview.queryByText('1', { includeHiddenElements: true }),
    ).toBeNull();
    expect(card().queryByText(t('overview.widget.visit.empty'))).toBeNull();
  },
  afterSave() {
    expect(screen.getAllByTestId(testID)).toHaveLength(1);
    expect(card().getByTestId('inline-visit-save')).toBeVisible();
    expect(card().queryByTestId('overview-saved-visit-questions')).toBeNull();
    expect(card().getByTestId(`${testID}-create`)).toBeVisible();
  },
  async failedGeneration(
    hasSaved: boolean,
    cause?:
      'answerUnverified' | 'recordsUnread' | 'staleEvidence' | 'unavailable',
  ) {
    const message =
      cause === 'staleEvidence'
        ? t('ragConversation.failureStaleEvidence')
        : cause === 'unavailable'
          ? t('ragConversation.unavailable')
          : cause
            ? t(`overview.widget.visit.${cause}`)
            : '결과를 준비하지 못했어요.';
    expect(await card().findByText(message)).toBeVisible();
    const saved = card().queryByTestId('overview-saved-visit-questions');
    if (hasSaved) expect(saved).toBeVisible();
    else expect(saved).toBeNull();
    expect(
      card().getByRole('button', { name: '진료 질문 만들기' }),
    ).toBeEnabled();
  },
  async generated(text: string, rationale?: string) {
    await screen.findByText(text);
    expect(card().getByText(text)).toBeVisible();
    expect(
      StyleSheet.flatten(card().getByText(text).props.style).fontWeight,
    ).toBe('700');
    expect(
      card().queryByTestId('overview-visit-question-bullet', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
    expect(card().getAllByRole('header')).toHaveLength(1);
    if (rationale) {
      expect(card().getByText(rationale, { exact: true })).toBeVisible();
      expect(card().queryByText('만든 이유')).toBeNull();
    }
    expect(
      card().getAllByTestId('overview-artifact-visit-questions-create'),
    ).toHaveLength(1);
    expect(card().getByTestId(`${testID}-create`)).toBeVisible();
  },
};
