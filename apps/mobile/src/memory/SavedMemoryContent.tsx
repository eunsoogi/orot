import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { formatDateTime, t } from '../i18n';
import type { AgentSavedMemory } from './unifiedSavedMemories';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Present the exact stored text, never parse it into newer facts or invent source-opening actions. */
export function SavedMemoryContent({ memory }: { memory: AgentSavedMemory }) {
  const { fontScale } = useWindowDimensions();
  if (memory.unavailableReason && !memory.historicalSnapshot)
    return (
      <AppText
        accessibilityRole="alert"
        style={styles.unavailable}
        testID="saved-memory-parent-unavailable"
      >
        {t('savedMemory.quarantinedParent')} {t('savedMemory.reviewAgain')}
      </AppText>
    );
  const kind = {
    preference: t('savedMemory.preference'),
    reviewed_interaction: t('savedMemory.reviewedInteraction'),
    task_context: t('savedMemory.taskContext'),
  }[memory.kind];
  const review =
    memory.provenance.reviewState === 'user_stated'
      ? t('savedMemory.userStated')
      : memory.provenance.reviewState === 'user_confirmed'
        ? t('savedMemory.confirmed')
        : t('savedMemory.reviewed');
  return (
    <>
      <View style={styles.content} testID="saved-memory-content">
        {memory.historicalSnapshot && (
          <View style={styles.context} testID="saved-memory-historical-context">
            <AppText style={styles.contextText}>
              {t('savedMemory.historicalSnapshot')}
            </AppText>
          </View>
        )}
        <AppText
          selectable={!memory.historicalSnapshot}
          style={styles.body}
          testID="saved-memory-verbatim"
        >
          {memory.text}
        </AppText>
        {memory.reviewAgain && (
          <AppText
            style={styles.unavailable}
            testID="saved-memory-review-again"
          >
            {t('savedMemory.reviewAgain')}
          </AppText>
        )}
      </View>
      <View style={styles.metadata} testID="saved-memory-metadata">
        {/* Identify the text itself so native tests can distinguish it from its AX label projection. */}
        <AppText
          accessibilityRole="header"
          style={styles.heading}
          testID="saved-memory-metadata-heading"
        >
          {t('savedMemory.metadataTitle')}
        </AppText>
        <View
          style={[
            styles.metadataGroups,
            fontScale > 1.3 && styles.largeTextGroups,
          ]}
          testID="saved-memory-metadata-groups"
        >
          <View
            style={
              fontScale <= 1.3 ? styles.metadataGroup : styles.stackedGroup
            }
          >
            <AppText style={styles.kind}>{kind}</AppText>
            <AppText style={styles.detail}>
              {t('savedMemory.savedAt', {
                date: formatDateTime(new Date(memory.createdAt)),
              })}
            </AppText>
          </View>
          <View
            style={
              fontScale <= 1.3 ? styles.metadataGroup : styles.stackedGroup
            }
          >
            <AppText style={styles.kind} testID="saved-memory-metadata-review">
              {review}
            </AppText>
            {!memory.historicalSnapshot && (
              <AppText style={styles.detail}>
                {t('savedMemory.sourceCount', {
                  count: memory.provenance.sourceIds.length,
                })}
              </AppText>
            )}
          </View>
        </View>
      </View>
    </>
  );
}
const styles = StyleSheet.create({
  content: {
    // The existing detail route already provides the shared reading insets.
    gap: appSpacing.md,
    minWidth: 0,
  },
  context: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: appColors.background,
    borderRadius: appRadii.sm,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.tight,
  },
  contextText: {
    color: appColors.text,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
    lineHeight: appLineHeights.subhead,
  },
  heading: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '700',
    lineHeight: appLineHeights.body,
  },
  // Unbounded text follows Dynamic Type and wraps in the native route's scroll lane.
  body: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    color: appColors.text,
  },
  metadata: {
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: appSpacing.md,
    paddingTop: appSpacing.lg,
  },
  // Basis is a preferred lane, not a minimum: narrow split views still wrap.
  metadataGroups: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.md,
  },
  largeTextGroups: { flexDirection: 'column', flexWrap: 'nowrap' },
  metadataGroup: {
    flexBasis: 200,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: appSpacing.xs,
  },
  stackedGroup: { minWidth: 0, gap: appSpacing.xs },
  kind: {
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.body,
    color: appColors.text,
    fontWeight: '600',
  },
  detail: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
    color: appColors.secondary,
  },
  unavailable: {
    fontSize: appFontSizes.headline,
    lineHeight: appLineHeights.title2,
    color: appColors.text,
  },
});
