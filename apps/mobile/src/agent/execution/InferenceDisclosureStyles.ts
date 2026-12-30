import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';
import {
  settingsGroupGap,
  settingsTextSurface,
} from '../../routes/settingsListColors';

export const disclosureStyles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  column: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    ...pageHeadingStyles.inset,
    gap: settingsGroupGap,
  },
  recipientsStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  recipientNames: { ...appTypography.bodyCompact, fontWeight: '500' },
  recipientNamesInline: { flex: 1, textAlign: 'right' },
  label: { ...appTypography.footnote, color: appColors.secondary },
  error: {
    ...appTypography.subhead,
    color: appColors.danger,
    paddingHorizontal: appSpacing.lg,
  },
  actions: { gap: appSpacing.md, paddingTop: appSpacing.xs },
  fullText: { gap: settingsGroupGap },
  fullTextTitle: appTypography.title2,
  section: { ...settingsTextSurface, gap: appSpacing.md },
  sectionTitle: appTypography.subheadStrong,
  group: { gap: appSpacing.xs },
  value: appTypography.calloutStrong,
  text: {
    ...appTypography.subhead,
    color: appColors.secondary,
  },
});
