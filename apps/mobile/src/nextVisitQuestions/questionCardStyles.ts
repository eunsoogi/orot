import { overviewQuestionBulletWidth } from './OverviewQuestionBullet';
import { StyleSheet } from 'react-native';
import type { NextVisitQuestionsTheme } from './types';
import { appRadii } from '../layout/appRadii';

/** A question card uses only app-supplied design tokens and preserves a large touch target. */
export function createQuestionCardStyles(
  theme: NextVisitQuestionsTheme,
  compact = false,
  overviewWidget = false,
) {
  const { colors, tokens } = theme;
  return StyleSheet.create({
    card: {
      gap: tokens.spacing.md,
      // Inline lists already live inside a padded conversation container.
      paddingHorizontal: compact ? 0 : tokens.spacing.md,
      paddingVertical: overviewWidget
        ? 0
        : compact
          ? tokens.spacing.xs
          : tokens.spacing.md,
      borderRadius: tokens.radii.card,
      borderWidth: 0,
      borderColor: colors.border,
      backgroundColor: overviewWidget ? 'transparent' : colors.surface,
    },
    headingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: overviewWidget ? tokens.spacing.xs : tokens.spacing.sm,
    },
    bullet: { alignSelf: 'flex-start', marginTop: tokens.spacing.sm },
    editableBullet: {
      alignSelf: 'flex-start',
      marginTop: tokens.minTouchTarget / 2 - overviewQuestionBulletWidth / 2,
    },
    heading: {
      color: colors.text,
      fontSize: tokens.typography.sizes.body,
      fontWeight: tokens.typography.weights.bold,
      flexShrink: 1,
    },
    numberBadge: {
      flexShrink: 0,
      width: 36,
      height: 36,
      borderRadius: appRadii.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.accentSubtle,
    },
    detailToggle: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 44,
      minWidth: 44,
    },
    inputGroup: { gap: tokens.spacing.xs },
    inputLabel: {
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.medium,
    },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: tokens.spacing.xs,
    },
    questionInput: {
      flex: 1,
      minWidth: 0,
      minHeight: tokens.minTouchTarget,
      padding: 0,
      // Center one text line beside the 44pt controls; the measured input
      // grows naturally for more lines and large text.
      paddingVertical: overviewWidget
        ? Math.max(
            0,
            (tokens.minTouchTarget - tokens.typography.sizes.body * 1.5) / 2,
          )
        : 0,
      color: colors.text,
      fontSize: tokens.typography.sizes.body,
      textAlignVertical: 'top',
      ...(overviewWidget && { fontWeight: tokens.typography.weights.bold }),
    },
    rationaleInput: {
      minHeight: tokens.minTouchTarget,
      padding: tokens.spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: tokens.radii.control,
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.body,
      textAlignVertical: 'top',
    },
    questionText: {
      flex: 1,
      minWidth: 0,
      color: colors.text,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.5,
      ...(overviewWidget && { fontWeight: tokens.typography.weights.bold }),
    },
    rationale: {
      ...(overviewWidget && {
        // Use the same start as the question after the ornamental marker.
        marginStart: overviewQuestionBulletWidth + tokens.spacing.xs,
        marginEnd: tokens.spacing.sm,
        marginBottom: tokens.spacing.xs,
      }),
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.45,
    },
    editableRationale: {
      marginStart:
        tokens.minTouchTarget +
        overviewQuestionBulletWidth +
        2 * tokens.spacing.xs,
    },
    priority: {
      minHeight: tokens.minTouchTarget,
      minWidth: tokens.minTouchTarget,
      alignItems: 'center',
      justifyContent: 'center',
    },
    priorityLabel: {
      color: colors.accentText,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.semibold,
    },
    evidenceHeading: {
      color: colors.text,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.semibold,
    },
    sourceButton: {
      minHeight: tokens.minTouchTarget,
      flexDirection: 'row',
      alignItems: 'center',
      gap: tokens.spacing.xs,
      paddingVertical: tokens.spacing.xs,
      borderTopWidth: 1,
      borderColor: colors.border,
    },
    sourceText: {
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.medium,
    },
    sourceContent: {
      color: colors.text,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.4,
    },
    openSource: {
      flex: 1,
      color: colors.accentText,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.semibold,
    },
    actionButton: {
      minWidth: tokens.minTouchTarget,
      minHeight: tokens.minTouchTarget,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: tokens.spacing.sm,
      borderRadius: tokens.radii.control,
      backgroundColor: colors.surfaceSubtle,
    },
    actionText: {
      color: colors.accentText,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.semibold,
    },
    disabled: { opacity: 0.5 },
  });
}
