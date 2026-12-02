import { useState } from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';

const compactGroupGap = 8;

/** The fixed shell fits the existing transcript by compacting the surrounding
 * chrome from the modal's safe height, not a guessed device model or orientation. */
export function useFixedVoiceCallFrame(
  active: boolean,
  hasSecondaryActions = false,
) {
  const { height, fontScale, width } = useWindowDimensions();
  const [frame, setFrame] = useState<{ window: string; height: number }>();
  const [spacing, setSpacing] = useState<{ layout: string; gap: number }>();
  const windowKey = width + ':' + height;
  const safeHeight = frame?.window === windowKey ? frame.height : height;
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    const nextHeight = nativeEvent.layout.height;
    if (nextHeight <= 0) return;
    setFrame(previous =>
      previous?.window === windowKey && previous.height === nextHeight
        ? previous
        : { window: windowKey, height: nextHeight },
    );
  };
  const compact = active && (safeHeight < 680 || fontScale >= 1.5);
  const layoutKey = [
    windowKey,
    safeHeight,
    fontScale,
    hasSecondaryActions,
  ].join(':');
  const gap = spacing?.layout === layoutKey ? spacing.gap : compactGroupGap;
  const onTranscriptLayout = (measured: number, preferred: number) => {
    if (!compact || !Number.isFinite(measured) || measured <= 0) return;
    const deficit = Math.round(preferred - measured);
    if (deficit <= 0 || gap === 0) return;
    // Two outer boundaries and one inside the center can yield decorative space.
    // A capped viewport cannot measure spare space, so only a new layout restores the preferred gaps.
    const boundaries = hasSecondaryActions ? 4 : 3;
    const nextGap = Math.max(0, gap - Math.ceil(deficit / boundaries));
    setSpacing(previous => {
      const applied =
        previous?.layout === layoutKey ? previous.gap : compactGroupGap;
      return applied === gap ? { layout: layoutKey, gap: nextGap } : previous;
    });
  };
  const groupSpacing = compact ? { gap } : undefined;
  return {
    compact,
    onLayout,
    onTranscriptLayout,
    groupSpacing,
    contentStyle: [
      fixedVoiceCallStyles.fixedContent,
      compact && fixedVoiceCallStyles.compactContent,
      groupSpacing,
    ],
    focusProps: active
      ? {
          style: [
            fixedVoiceCallStyles.focus,
            compact && fixedVoiceCallStyles.compactFocus,
          ],
        }
      : {},
  };
}

/** Layout-only adjustments; transcript sizing and behavior stay with its own viewport. */
export const fixedVoiceCallStyles = StyleSheet.create({
  fixedContent: { flex: 1, padding: 24, gap: 24 },
  compactContent: { padding: 12 },
  compactCenter: { minHeight: 0 },
  // Short safe height tightens the stack, never changes its visual or reading order.
  focus: {
    width: '100%',
    flexShrink: 0,
    flexDirection: 'column',
    alignItems: 'center',
    gap: 20,
  },
  compactFocus: { gap: 8 },
  compactActions: { gap: 12 },
  compactAction: { gap: 4 },
  compactDisc: { width: 56, height: 56, borderRadius: 28 },
});
