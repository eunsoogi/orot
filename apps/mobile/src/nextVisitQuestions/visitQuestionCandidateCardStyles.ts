import { StyleSheet } from 'react-native';
import { appRadii } from '../layout/appRadii';
import type { NextVisitQuestionsTheme } from './types';

const CHECK_BADGE_DIAMETER = 24;

/** Full-width unified selection card tokens for Visit Questions candidates. */
export function createVisitQuestionCandidateCardStyles(
  theme: NextVisitQuestionsTheme,
) {
  const { colors, tokens } = theme;
  return StyleSheet.create({
    card: {
      width: '100%',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: tokens.radii.card,
      borderWidth: 1,
      padding: tokens.spacing.lg,
      gap: tokens.spacing.md,
    },
    cardSelected: {
      backgroundColor: colors.accentSubtle,
      borderColor: colors.accent,
      borderWidth: 1.5,
    },
    cardDisabled: {
      opacity: 0.6,
    },
    cardBody: {
      width: '100%',
      gap: tokens.spacing.xs,
    },
    questionText: {
      width: '100%',
      color: colors.text,
      fontSize: tokens.typography.sizes.body,
      fontWeight: tokens.typography.weights.bold,
      lineHeight: tokens.typography.sizes.body * 1.45,
    },
    savedMark: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: tokens.spacing.xs,
    },
    savedMarkText: {
      flexShrink: 1,
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.caption,
      lineHeight: tokens.typography.sizes.caption * 1.5,
    },
    rationale: {
      width: '100%',
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.45,
    },
    editorSection: {
      width: '100%',
      gap: tokens.spacing.md,
    },
    questionInput: {
      flex: 1,
      minWidth: 0,
      minHeight: tokens.minTouchTarget,
      paddingVertical: tokens.spacing.sm,
      color: colors.text,
      fontSize: tokens.typography.sizes.body,
      fontWeight: tokens.typography.weights.bold,
      textAlignVertical: 'top',
    },
    kindNotice: {
      color: colors.accentText,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.semibold,
    },
    footerRow: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: tokens.spacing.sm,
    },
    footerSources: {
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 0,
    },
    footerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: tokens.spacing.xs,
      marginStart: 'auto',
    },
    editButton: {
      minHeight: tokens.minTouchTarget,
      minWidth: tokens.minTouchTarget,
      paddingHorizontal: tokens.spacing.sm,
      borderRadius: appRadii.full,
      alignItems: 'center',
      justifyContent: 'center',
    },
    editButtonText: {
      color: colors.accentText,
      fontSize: tokens.typography.sizes.caption,
      fontWeight: tokens.typography.weights.semibold,
    },
    checkTarget: {
      minWidth: tokens.minTouchTarget,
      minHeight: tokens.minTouchTarget,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkCircle: {
      width: CHECK_BADGE_DIAMETER,
      height: CHECK_BADGE_DIAMETER,
      borderRadius: appRadii.full,
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkCircleSelected: {
      borderColor: colors.accent,
      backgroundColor: colors.accent,
    },
  });
}
