import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { GlassIconButton } from '../layout/GlassIconButton';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

interface SavedOutputAction {
  readonly title: string;
  readonly description: string;
  readonly onPress: () => void;
  readonly testID: string;
}

/** Keeps the page hierarchy and saved browsing actions inside the history page's single scroll. */
export function ConversationHistoryHeader({
  conversationCount,
  onCreateSession,
  onOpenSavedAnalysis,
  onOpenSavedVisitQuestions,
  showNewSession,
}: {
  readonly conversationCount: number;
  readonly onCreateSession: () => void;
  readonly onOpenSavedAnalysis?: () => void;
  readonly onOpenSavedVisitQuestions?: () => void;
  readonly showNewSession: boolean;
}) {
  const renderTitle = (hosted = false) => (
    <Text
      accessibilityRole="header"
      style={[styles.heading, hosted && styles.hostedHeading]}
      testID="conversation-history-title"
    >
      {t('ragConversation.history.title')}
    </Text>
  );
  const hosted = useNavigationRegisteredRouteHeading(renderTitle(true), {
    enabled: !showNewSession,
    gap: appSpacing.sm,
    insets: { paddingHorizontal: appSpacing.xxl, paddingTop: appSpacing.xl },
  });
  return (
    <View
      style={[styles.header, hosted && styles.hostedHeader]}
      testID="conversation-history-header"
    >
      {hosted ? null : (
        <View style={styles.titleRow} testID="conversation-history-title-row">
          {renderTitle()}
          {showNewSession ? (
            <GlassIconButton
              accessibilityRole="button"
              accessibilityLabel={t('ragConversation.history.newConversation')}
              style={styles.newButton}
              onPress={onCreateSession}
              testID="conversation-history-new"
              symbolName="plus"
            />
          ) : null}
        </View>
      )}
      <Text style={styles.count} testID="conversation-history-count">
        {t('ragConversation.history.count', { count: conversationCount })}
      </Text>
      <ConversationSavedOutputActions
        onOpenSavedAnalysis={onOpenSavedAnalysis}
        onOpenSavedVisitQuestions={onOpenSavedVisitQuestions}
      />
    </View>
  );
}

/** The same local archive actions are available from both history presentations. */
export function ConversationSavedOutputActions({
  onOpenSavedAnalysis,
  onOpenSavedVisitQuestions,
}: {
  readonly onOpenSavedAnalysis?: () => void;
  readonly onOpenSavedVisitQuestions?: () => void;
}) {
  const savedOutputs: SavedOutputAction[] = [];
  if (onOpenSavedAnalysis) {
    savedOutputs.push({
      title: t('ragConversation.history.savedAnalysis'),
      description: t('ragConversation.history.savedAnalysisDescription'),
      onPress: onOpenSavedAnalysis,
      testID: 'conversation-saved-analysis',
    });
  }
  if (onOpenSavedVisitQuestions) {
    savedOutputs.push({
      title: t('ragConversation.history.savedVisitQuestions'),
      description: t('ragConversation.history.savedVisitQuestionsDescription'),
      onPress: onOpenSavedVisitQuestions,
      testID: 'conversation-saved-visit-questions',
    });
  }

  if (!savedOutputs.length) return null;
  return (
    <View
      style={styles.savedOutputs}
      testID="conversation-history-saved-outputs"
    >
      <Text
        accessibilityRole="header"
        style={styles.savedOutputsTitle}
        testID="conversation-history-saved-outputs-title"
      >
        {t('ragConversation.history.savedOutputsTitle')}
      </Text>
      {savedOutputs.map(output => (
        <Pressable
          key={output.testID}
          accessibilityRole="button"
          accessibilityLabel={`${output.title}, ${output.description}`}
          accessibilityHint={t('ragConversation.history.savedOutputOpenHint')}
          style={({ pressed }) => [
            styles.savedOutput,
            pressed && styles.savedOutputPressed,
          ]}
          onPress={output.onPress}
          testID={output.testID}
        >
          <View style={styles.savedOutputText}>
            <Text style={styles.savedOutputTitle}>{output.title}</Text>
            <Text style={styles.savedOutputDescription}>
              {output.description}
            </Text>
          </View>
          <AppSymbol name="chevron.right" color={appColors.secondary} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: appSpacing.xxl,
    paddingTop: appSpacing.xl,
    paddingBottom: appSpacing.sm,
    gap: appSpacing.sm,
  },
  hostedHeader: { paddingTop: 0 },
  hostedHeading: { flex: 0 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: appSpacing.md },
  heading: {
    flex: 1,
    minWidth: 0,
    fontSize: appFontSizes.pageTitle,
    fontWeight: '700',
  },
  count: { color: appColors.secondary, fontSize: appFontSizes.subhead },
  newButton: {
    width: 44,
    height: 44,
    borderRadius: appRadii.full,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedOutputs: { marginTop: appSpacing.sm, gap: appSpacing.sm },
  savedOutputsTitle: { fontSize: appFontSizes.headline, fontWeight: '600' },
  // Filled saved-result rows retain their labels, chevrons and pressed feedback without a decorative frame.
  savedOutput: {
    minHeight: 64,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
    borderRadius: appRadii.lg,
    borderWidth: 0,
    backgroundColor: appColors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
  },
  savedOutputPressed: { opacity: 0.76 },
  savedOutputText: { flex: 1, minWidth: 0, gap: appSpacing.xs },
  savedOutputTitle: { fontSize: appFontSizes.body, fontWeight: '600' },
  savedOutputDescription: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
  },
});
