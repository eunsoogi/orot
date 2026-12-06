import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';

export const CONVERSATION_SECTION_GAP = 20;
const userMessagePosition = { alignSelf: 'flex-end', maxWidth: '85%' } as const;
const userMessageSurface = {
  backgroundColor: appColors.primaryAction,
  borderRadius: 18,
};

/** Gives the history a flexible viewport above the fixed composer. */
export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: appColors.background },
  header: { paddingHorizontal: 20, paddingTop: 16, gap: 8 },
  provider: { marginTop: 0 },
  sessionActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
  sessionAction: {
    width: 44,
    height: 44,
    borderRadius: 22,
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
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 0,
  },
  empty: {
    color: appColors.secondary,
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 28,
  },
  userMessage: { ...userMessagePosition, ...userMessageSurface },
  userMessagePosition,
  userMessageSurface,
  // Fabric interop offsets a legacy host's content frame by its padding.
  // Keep the inset on this existing standard View instead.
  userMessageBody: { padding: 14 },
  userPhotoSequence: { gap: 6 },
  // Reserve the opposite lane proportionally, including on narrow content panels.
  assistantBubbleSequence: { gap: 12 },
  assistantMessage: { alignSelf: 'flex-start', maxWidth: '85%', gap: 8 },
  speaker: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: appColors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  role: { fontSize: 16, fontWeight: '700' },
  assistantBody: {
    borderRadius: 22,
    backgroundColor: appColors.surface,
  },
  assistantBodyContent: { padding: 18, gap: 14 },
  // Fix structured content width without removing the opposite speaker lane.
  visitQuestionsMessage: { width: '85%' },
  // Reclaim only 10pt of the body's 18pt padding for structured questions.
  // The region and its controls remain 8pt inside the bubble's actual bounds.
  visitQuestionsRegion: { marginHorizontal: -10 },
  compactStreamingBody: { paddingBottom: 0 },
  messageText: { fontSize: 16, lineHeight: 24 },
  activity: { color: appColors.secondary, fontSize: 14, lineHeight: 20 },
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
    gap: 10,
    paddingHorizontal: 0,
    paddingVertical: 2,
  },
  toolEventName: {
    flex: 1,
    color: appColors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  toolEventStatus: {
    color: appColors.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  toolEventDetails: {
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: appColors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  toolEventSection: { gap: 4 },
  toolEventSectionLabel: {
    color: appColors.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  toolEventSourceGroup: { gap: 6 },
  // Source actions remain easy to reach when the transcript is enlarged or scrolling.
  toolEventSource: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: appColors.surface,
  },
  toolEventValue: { color: appColors.text, fontSize: 14, lineHeight: 20 },
  userText: { color: appColors.onPrimary },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
    maxWidth: 210,
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderWidth: 1,
    borderRadius: 24,
  },
  sourcedPassages: { gap: 12 },
  sourcedPassage: { gap: 4 },
  passageSourceControl: { alignSelf: 'flex-start', maxWidth: '100%' },
  sourcesViewport: { flexGrow: 0 },
  sources: { flexDirection: 'row', gap: 8 },
  sourceText: { flexShrink: 1, fontSize: 13, lineHeight: 18 },
  // A report's wrapped sources: whole names, up to the available width.
  wrappedSource: { maxWidth: '100%', alignSelf: 'flex-start' },
  wrappedSources: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: 8,
    minWidth: 0,
  },
  composerArea: {
    paddingHorizontal: 20,
    gap: 4,
    paddingTop: 16,
  },
  compactComposerArea: { paddingTop: 0, gap: 0 },
  composerStatus: { color: appColors.secondary },
  composerRecovery: { backgroundColor: appColors.background },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  composerField: {
    position: 'relative',
    borderWidth: 0,
    // Text is a sibling overlay of the native material and needs the same rounded viewport.
    borderRadius: 28,
    overflow: 'hidden',
  },
  composerEditor: { flex: 1, minWidth: 0, position: 'relative' },
  composerSendSlot: { width: 44, height: 44, flexShrink: 0 },
  input: {
    backgroundColor: 'transparent',
    borderRadius: 24,
    color: appColors.text,
    minHeight: 44,
    fontSize: 16,
    lineHeight: 22,
    // Actions have their own layout slots; the editable area has no overlay.
    paddingHorizontal: 10,
    paddingTop: 11,
    paddingBottom: 11,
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
    borderRadius: 26,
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
    fontSize: 12,
    lineHeight: 18,
  },
  // Use the primary foreground token for caution text over the transcript.
  composerDisclaimer: { color: appColors.text },
  error: { color: appColors.danger },
});
