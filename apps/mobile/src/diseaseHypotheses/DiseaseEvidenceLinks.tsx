import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { ConversationSources } from '../ragConversation/ConversationSources';

/** Legacy results retain the clinical relationship of each source group outside its accompanying card. */
export function EvidenceLinks({
  title,
  references,
  onOpenSource,
}: {
  readonly title: string;
  readonly references: readonly EvidenceReference[];
  readonly onOpenSource: (reference: EvidenceReference) => void;
}) {
  const [linkError, setLinkError] = useState(false);
  if (references.length === 0) return null;
  return (
    <View style={styles.section}>
      <AppText style={styles.label}>{title}</AppText>
      <ConversationSources
        references={references}
        onOpenSource={onOpenSource}
        onLinkError={() => setLinkError(true)}
        wrap
      />
      {linkError ? (
        <AppText accessibilityRole="alert">
          {t('summaryEvidence.openFailed')}
        </AppText>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  section: { gap: appSpacing.xs },
  label: { fontWeight: '700', marginTop: appSpacing.xs },
});
