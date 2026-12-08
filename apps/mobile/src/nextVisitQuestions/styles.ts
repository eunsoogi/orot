import { StyleSheet } from 'react-native';
import { BOTTOM_NAVIGATION_CONTENT_INSET } from '../navigation/navigationLayout';
import type { NextVisitQuestionsTheme } from './types';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

export const nextVisitContentGutter = 24;

/** Screen spacing and colors come from the app theme so this feature adds no local palette. */
export function createNextVisitStyles(theme: NextVisitQuestionsTheme) {
  const { colors, tokens } = theme;
  return StyleSheet.create({
    fill: { flex: 1 },
    container: {
      flexGrow: 1,
      gap: tokens.spacing.lg,
      padding: nextVisitContentGutter,
      backgroundColor: colors.canvas,
    },
    title: {
      color: colors.text,
      fontSize: tokens.typography.sizes.title,
      fontWeight: tokens.typography.weights.bold,
    },
    // Offset the panel gap so moving the heading preserves its former spacing above the provider.
    contextHeading: { marginBottom: -tokens.spacing.sm },
    introduction: {
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.5,
    },
    section: {
      gap: tokens.spacing.md,
    },
    adaptivePanel: { gap: tokens.spacing.xxl },
    sectionHeading: {
      color: colors.text,
      fontSize: tokens.typography.sizes.heading,
      fontWeight: tokens.typography.weights.semibold,
    },
    body: {
      color: colors.text,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.45,
    },
    muted: {
      color: colors.textMuted,
      fontSize: tokens.typography.sizes.caption,
      lineHeight: tokens.typography.sizes.caption * 1.45,
    },
    button: {
      minHeight: tokens.minTouchTarget,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: tokens.spacing.lg,
      paddingVertical: tokens.spacing.sm,
      borderRadius: tokens.radii.control,
      backgroundColor: colors.accent,
    },
    buttonText: {
      color: colors.onAccent,
      fontSize: tokens.typography.sizes.body,
      fontWeight: tokens.typography.weights.semibold,
    },
    secondaryButton: {
      minHeight: tokens.minTouchTarget,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: tokens.spacing.md,
      paddingVertical: tokens.spacing.sm,
      borderRadius: tokens.radii.control,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    secondaryButtonText: {
      color: colors.accentText,
      fontSize: tokens.typography.sizes.body,
      fontWeight: tokens.typography.weights.medium,
    },
    linkButton: {
      minHeight: tokens.minTouchTarget,
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: appSpacing.tight,
    },
    warning: {
      padding: tokens.spacing.md,
      borderRadius: tokens.radii.control,
      backgroundColor: colors.warningSurface,
      color: colors.warning,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.45,
    },
    error: {
      padding: tokens.spacing.md,
      borderRadius: tokens.radii.control,
      backgroundColor: colors.dangerSurface,
      color: colors.danger,
      fontSize: tokens.typography.sizes.body,
      lineHeight: tokens.typography.sizes.body * 1.45,
    },
    success: {
      color: colors.accentText,
      fontSize: tokens.typography.sizes.body,
    },
    caveatBox: {
      flexDirection: 'row',
      gap: appSpacing.sm,
      padding: appSpacing.md,
      borderRadius: appRadii.control,
      backgroundColor: colors.warningSurface,
    },
    caveatContent: { flex: 1, gap: appSpacing.xs },
    caveatText: {
      color: colors.warning,
      fontSize: tokens.typography.sizes.caption,
      lineHeight: tokens.typography.sizes.caption * 1.5,
    },
    savedHeading: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: appSpacing.sm,
      paddingTop: appSpacing.lg,
      borderTopWidth: 1,
      borderColor: colors.border,
    },
    savedStatus: {
      marginLeft: 'auto',
      flexDirection: 'row',
      alignItems: 'center',
      gap: appSpacing.xs,
    },
    savedStatusText: {
      color: colors.success,
      fontSize: tokens.typography.sizes.caption,
    },
    reviewActions: {
      paddingHorizontal: tokens.spacing.lg,
      paddingTop: tokens.spacing.sm,
      paddingBottom: tokens.spacing.md,
      // This fixed footer sits above the parent's bottom navigation, including while the keyboard resizes the route.
      marginBottom: BOTTOM_NAVIGATION_CONTENT_INSET,
      borderTopWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.canvas,
    },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.spacing.sm },
    disabled: { opacity: 0.5 },
  });
}
