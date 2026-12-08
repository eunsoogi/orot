import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

const styles = StyleSheet.create({
  // AppointmentsScreen adds the shared page gutter with the shell clearance.
  container: {
    gap: appSpacing.lg,
    backgroundColor: appColors.background,
    flexGrow: 1,
  },
  scroll: { flex: 1 },
  panel: { flexGrow: 1, minWidth: 0, gap: appSpacing.lg },
  list: { gap: appSpacing.md },
  listSection: { gap: appSpacing.compact },
  listSectionTitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '700',
  },
  selectionCard: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  // Keep focus visibly distinct without changing the card's outline or dimensions.
  selectionCardSelected: {
    backgroundColor: appColors.primarySoft,
  },
  nextVisitBadge: {
    alignSelf: 'flex-start',
    backgroundColor: appColors.background,
    borderColor: appColors.primary,
    borderRadius: appRadii.sm,
    borderWidth: 1,
    color: appColors.primaryText,
    fontSize: appFontSizes.subhead,
    fontWeight: '700',
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.xs,
  },
  historyStatus: { color: appColors.secondary, fontWeight: '600' },
  message: { color: appColors.secondary, fontSize: appFontSizes.callout },
  selectionPrompt: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: 1,
    color: appColors.secondary,
    padding: appSpacing.lg,
  },
  error: { color: appColors.danger },
  // The borderless detail is a sibling of the selected button, not an interactive child.
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    gap: appSpacing.md,
    padding: appSpacing.lg,
    marginHorizontal: appSpacing.sm,
  },
  cardEyebrow: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '700',
  },
  cardFacts: { gap: appSpacing.tight },
  detailStatus: { color: appColors.secondary, fontWeight: '600' },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.sm,
    minWidth: 0,
  },
  cardHeaderClinic: { flex: 1, minWidth: 0 },
  clinic: {
    color: appColors.text,
    fontSize: appFontSizes.title3,
    fontWeight: '600',
  },
  cancelAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  form: {
    alignSelf: 'center',
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: 1,
    gap: appSpacing.md,
    maxWidth: 560,
    padding: appSpacing.lg,
    width: '100%',
  },
  input: {
    minHeight: 48,
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    borderWidth: 1,
    color: appColors.text,
    padding: appSpacing.md,
  },
  note: { minHeight: 48 },
  hint: { color: appColors.secondary, fontSize: appFontSizes.footnote },
});

export default styles;
