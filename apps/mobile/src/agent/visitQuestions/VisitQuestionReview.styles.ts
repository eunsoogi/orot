import { StyleSheet } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';
import { appRadii } from '../../layout/appRadii';

// Shared screen and card styling keeps the review controls visually consistent.
export const visitQuestionReviewStyles = StyleSheet.create({
  container: { gap: appSpacing.md, padding: appSpacing.lg },
  title: { color: '#172554', fontSize: appFontSizes.title1, fontWeight: '700' },
  appointment: { color: '#334155', fontSize: appFontSizes.callout },
  notice: {
    color: '#334155',
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  error: {
    color: '#9f1239',
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  card: {
    backgroundColor: '#fff',
    borderColor: '#cbd5e1',
    borderRadius: appRadii.lg,
    borderWidth: 1,
    gap: appSpacing.compact,
    padding: appSpacing.cozy,
  },
  cardHeading: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  questionNumber: {
    color: '#172554',
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  actions: { flexDirection: 'row', gap: appSpacing.tight },
  smallButton: {
    backgroundColor: '#f1f5f9',
    borderRadius: appRadii.sm,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.sm,
  },
  questionInput: {
    borderColor: '#94a3b8',
    borderRadius: appRadii.md,
    borderWidth: 1,
    color: '#0f172a',
    fontSize: appFontSizes.body,
    minHeight: 58,
    padding: appSpacing.compact,
    textAlignVertical: 'top',
  },
  rationaleInput: {
    borderColor: '#cbd5e1',
    borderRadius: appRadii.md,
    borderWidth: 1,
    color: '#334155',
    fontSize: appFontSizes.subhead,
    minHeight: 48,
    padding: appSpacing.compact,
    textAlignVertical: 'top',
  },
  priorityButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#eef2ff',
    borderRadius: appRadii.md,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
  buttonText: {
    color: '#1e3a8a',
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
  evidenceHeading: {
    color: '#334155',
    fontSize: appFontSizes.subhead,
    fontWeight: '700',
    marginTop: appSpacing.xs,
  },
  evidence: {
    backgroundColor: '#f8fafc',
    borderRadius: appRadii.md,
    gap: appSpacing.xs,
    padding: appSpacing.compact,
  },
  evidenceSource: {
    color: '#475569',
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
  evidenceContent: {
    color: '#0f172a',
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  footer: {
    flexDirection: 'row',
    gap: appSpacing.compact,
    justifyContent: 'flex-end',
    marginTop: appSpacing.xs,
  },
  secondaryButton: {
    borderColor: '#64748b',
    borderRadius: appRadii.md,
    borderWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
  },
  confirmButton: {
    backgroundColor: '#1d4ed8',
    borderRadius: appRadii.md,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.xl,
    paddingVertical: appSpacing.md,
  },
  confirmText: {
    color: '#fff',
    fontSize: appFontSizes.callout,
    fontWeight: '700',
  },
  disabledButton: { backgroundColor: '#94a3b8' },
});
