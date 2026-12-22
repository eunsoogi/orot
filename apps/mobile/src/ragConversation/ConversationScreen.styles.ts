import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { pillTextEditingStyle } from '../layout/PillTextInput';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export const CONVERSATION_SECTION_GAP = 20;
const userMessagePosition = { alignSelf: 'flex-end', maxWidth: '85%' } as const;
const userMessageSurface = {
  backgroundColor: appColors.primaryAction,
  borderRadius: appRadii.card,
};

/** Gives the history a flexible viewport above the fixed composer. */
export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: appColors.background },
  header: {
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.lg,
    gap: appSpacing.sm,
  },
  provider: { marginTop: 0 },
  sessionActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: appSpacing.md,
  },
  sessionAction: {
    width: 44,
    height: 44,
    borderRadius: appRadii.full,
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: 'transparent',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { flex: 1, minHeight: 0 },
  history: { flex: 1, minHeight: 0 },
  container: {
    gap: CONVERSATION_SECTION_GAP,
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.xxl,
    paddingBottom: 0,
  },
  empty: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
    textAlign: 'center',
    marginTop: appSpacing.bottom,
  },
  userMessage: { ...userMessagePosition, ...userMessageSurface },
  userMessagePosition,
  userMessageSurface,
  // Fabric interop offsets a legacy host's content frame by its padding.
  // Keep the inset on this existing standard View instead.
  userMessageBody: { padding: appSpacing.cozy },
  userPhotoSequence: { gap: appSpacing.tight },
  // Reserve the opposite lane proportionally, including on narrow content panels.
  assistantBubbleSequence: { gap: appSpacing.md },
  assistantMessage: {
    alignSelf: 'flex-start',
    maxWidth: '85%',
    gap: appSpacing.sm,
  },
  speaker: { flexDirection: 'row', alignItems: 'center', gap: appSpacing.md },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: appRadii.full,
    backgroundColor: appColors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  role: { fontSize: appFontSizes.body, fontWeight: '700' },
  assistantBody: {
    borderRadius: appRadii.xxl,
    backgroundColor: appColors.surface,
  },
  assistantBodyContent: { padding: appSpacing.xl, gap: appSpacing.cozy },
  // Fix structured content width without removing the opposite speaker lane.
  visitQuestionsMessage: { width: '85%' },
  // Reclaim only 10pt of the body's 18pt padding for structured questions.
  // The region and its controls remain 8pt inside the bubble's actual bounds.
  visitQuestionsRegion: { marginHorizontal: -appSpacing.compact },
  compactStreamingBody: { paddingBottom: 0 },
  messageText: { fontSize: appFontSizes.body, lineHeight: appLineHeights.body },
  activity: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  toolEvents: { gap: 0 },
  toolEventsHidden: { display: 'none' },
  toolEventCard: {
    // Secondary activity keeps touch targets without prominent nested cards.
    backgroundColor: 'transparent',
  },
  // Tighten line spacing, never the 44pt target or dynamically scaled text.
  toolEventToggle: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.compact,
    paddingHorizontal: 0,
    paddingVertical: appSpacing.micro,
  },
  toolEventName: {
    flex: 1,
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  toolEventStatus: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
  toolEventDetails: {
    gap: appSpacing.sm,
    borderTopWidth: 1,
    borderTopColor: appColors.border,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
  // Inline and sidebar activity use the same fill without a static outline.
  toolEventSourceWithoutOutline: { borderWidth: 0 },
  toolEventSection: { gap: appSpacing.xs },
  toolEventSectionLabel: {
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
  toolEventSourceGroup: { gap: appSpacing.tight },
  // Source actions remain easy to reach when the transcript is enlarged or scrolling.
  toolEventSource: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.sm,
    borderRadius: appRadii.md,
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: appColors.surface,
  },
  toolEventValue: {
    color: appColors.text,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  userText: { color: appColors.onPrimary },
  attachedFile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.tight,
  },
  attachedFileName: { color: appColors.onPrimary, flexShrink: 1 },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.tight,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
    minHeight: 44,
    maxWidth: 210,
    // The source and overflow pills share the surface fill without a persistent stroke.
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xxl,
  },
  sourcedPassages: { gap: appSpacing.md },
  sourcedPassage: { gap: appSpacing.xs },
  passageSourceControl: { alignSelf: 'flex-start', maxWidth: '100%' },
  sourcesViewport: { flexGrow: 0 },
  sources: { flexDirection: 'row', gap: appSpacing.sm },
  sourceText: {
    flexShrink: 1,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
  // A report's wrapped sources: whole names, up to the available width.
  wrappedSource: { maxWidth: '100%', alignSelf: 'flex-start' },
  wrappedSources: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: appSpacing.sm,
    minWidth: 0,
  },
  composerArea: {
    paddingHorizontal: appSpacing.xl,
    gap: appSpacing.xs,
    paddingTop: appSpacing.lg,
  },
  compactComposerArea: { paddingTop: 0, gap: 0 },
  composerStatus: { color: appColors.secondary },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  composerField: {
    position: 'relative',
    borderWidth: 0,
    // Text is a sibling overlay of the native material and needs the same rounded viewport.
    borderRadius: appRadii.glass,
    overflow: 'hidden',
  },
  composerEditor: { flex: 1, minWidth: 0, position: 'relative' },
  composerSendSlot: { width: 44, height: 44, flexShrink: 0 },
  input: {
    backgroundColor: 'transparent',
    borderRadius: appRadii.xxl,
    ...pillTextEditingStyle,
    lineHeight: appLineHeights.callout,
    // Actions have their own layout slots; the editable area has no overlay.
    paddingHorizontal: appSpacing.compact,
    paddingTop: appSpacing.md,
    paddingBottom: appSpacing.md,
  },
  placeholderMeasurement: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    opacity: 0,
    minHeight: 0,
    maxHeight: undefined,
  },
  send: {
    borderRadius: appRadii.full,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  disabled: { opacity: 0.45 },
  disclaimer: {
    color: appColors.secondary,
    textAlign: 'center',
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.footnote,
  },
  // Use the primary foreground token for caution text over the transcript.
  composerDisclaimer: { color: appColors.text },
  error: { color: appColors.danger },
});
