import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Shared responsive onboarding geometry; no saved preference state lives here. */
export const appearanceEditorStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: appColors.background },
  content: {
    flexGrow: 1,
    padding: appSpacing.xxl,
    gap: appSpacing.lg,
  },
  onboardingContent: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  title: {
    fontSize: appFontSizes.heading,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: appSpacing.xxl,
  },
  editorTitle: { textAlign: 'left' },
  preview: {
    alignItems: 'center',
    gap: appSpacing.lg,
    paddingVertical: appSpacing.xl,
  },
  previewDisc: {
    width: 160,
    height: 160,
    borderRadius: appRadii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.primarySoft,
  },
  previewName: {
    fontSize: appFontSizes.title1,
    fontWeight: '600',
    textAlign: 'center',
  },
  choiceDisc: {
    width: 64,
    height: 64,
    borderRadius: appRadii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.surface,
    borderWidth: 1,
    borderColor: appColors.border,
  },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: appSpacing.sm,
  },
  choice: {
    minWidth: 64,
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: appSpacing.xs,
    padding: 0,
    borderRadius: appRadii.lg,
  },
  selected: { borderWidth: 2, borderColor: appColors.primaryText },
  input: {
    minHeight: 48,
    padding: appSpacing.md,
    borderWidth: 1,
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    color: appColors.text,
    backgroundColor: appColors.surface,
  },
  error: { color: appColors.danger },
});
