import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { styles } from './ConversationScreen.styles';

/** Says that the text below is a draft whose answer was interrupted. */
export function ConversationIncompleteNotice() {
  return (
    <>
      <Text style={styles.activity}>
        {t('aiActivity.draft.incompleteHeading')}
      </Text>
      <Text style={styles.activity}>
        {t('aiActivity.draft.incompleteNote')}
      </Text>
    </>
  );
}
