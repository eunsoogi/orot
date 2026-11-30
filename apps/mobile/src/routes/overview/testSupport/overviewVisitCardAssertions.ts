import { screen, within } from '@testing-library/react-native';
import { t } from '../../../i18n';

const testID = 'overview-artifact-visit-questions';
const card = () => within(screen.getByTestId(testID));

export const overviewVisitCard = {
  async saved(text: string) {
    expect(await card().findByText(text)).toBeVisible();
    expect(card().getByTestId('overview-saved-visit-questions')).toBeVisible();
    expect(card().queryByText(t('overview.artifact.visitEmpty'))).toBeNull();
    expect(card().queryByText('1', { includeHiddenElements: true })).toBeNull();
    expect(
      card().queryByText(t('visitDayQuestions.currentQuestions')),
    ).toBeNull();
  },
  afterSave() {
    expect(screen.getAllByTestId(testID)).toHaveLength(1);
    expect(card().getByTestId('inline-visit-save')).toBeVisible();
    expect(screen.queryByTestId('overview-saved-visit-questions')).toBeNull();
    expect(card().queryByTestId(`${testID}-create`)).toBeNull();
  },
  async generated(text: string) {
    expect(await card().findByDisplayValue(text)).toBeVisible();
    expect(card().getByTestId('inline-visit-save')).toBeVisible();
    expect(screen.queryByTestId('overview-saved-visit-questions')).toBeNull();
  },
};
