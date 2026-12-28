import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { styles } from './ConversationScreen.styles';
import { ToolSourceLockedError } from './personalToolSourceRoute';

/** Why a source did not open, by the key of its row. */
export type ToolSourceErrors = Readonly<Record<string, unknown>>;

/** A locked device says what every other personal source says then. */
export function ToolSourceError({ error }: { readonly error: unknown }) {
  if (!error) return null;
  return (
    <Text accessibilityRole="alert" style={styles.error}>
      {t(
        error instanceof ToolSourceLockedError
          ? 'aiFeatures.source.unavailable'
          : 'ragConversation.tool.sourceUnavailable',
      )}
    </Text>
  );
}
