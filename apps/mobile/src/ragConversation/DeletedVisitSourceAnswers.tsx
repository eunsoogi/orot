import { View } from 'react-native';
import type { VisitQuestionRecord } from '@orot/domain';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import { styles } from './manualVisitRecordStyles';

/** The authored answer is readable without any action for opening the deleted source. */
export function DeletedVisitSourceAnswers({
  records,
}: {
  readonly records: readonly VisitQuestionRecord[];
}) {
  return records.map(record => (
    <View
      key={record.id}
      style={styles.card}
      testID="visit-answer-source-deleted"
    >
      <AppText>{t('visitQuestions.manual.source.deleted')}</AppText>
      <AppText>
        {record.answer ?? t('visitQuestions.manual.answer.empty')}
      </AppText>
    </View>
  ));
}
