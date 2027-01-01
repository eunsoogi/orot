import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

const compactGroupGap = 8;
type ViewportMeasurement = {
  width: number;
  height: number;
  preferredHeight: number;
};
export type FixedVoiceCallLayoutReader = () => {
  window: { width: number; height: number; fontScale: number };
  shell: { width: number; height: number } | null;
  viewport: ViewportMeasurement | null;
  compact: boolean;
  groupGap: number;
};

/** The fixed shell fits the existing transcript by compacting the surrounding
 * chrome from the modal's safe height, not a guessed device model or orientation. */
export function useFixedVoiceCallFrame(
  active: boolean,
  hasSecondaryActions = false,
  observation?: Ref<FixedVoiceCallLayoutReader>,
) {
  const { height, fontScale, width } = useWindowDimensions();
  const [frame, setFrame] = useState<{
    window: string;
    width: number;
    height: number;
  }>();
  const [spacing, setSpacing] = useState<{ layout: string; gap: number }>();
  const windowKey = width + ':' + height;
  const shell = frame?.window === windowKey ? frame : null;
  const safeHeight = shell?.height ?? height;
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    const { width: nextWidth, height: nextHeight } = nativeEvent.layout;
    if (nextHeight <= 0) return;
    setFrame(previous =>
      previous?.window === windowKey &&
      previous.height === nextHeight &&
      previous.width === nextWidth
        ? previous
        : { window: windowKey, width: nextWidth, height: nextHeight },
    );
  };
  const compact = active && (safeHeight < 680 || fontScale >= 1.5);
  const short = active && safeHeight < 480;
  // The first safe-area measurement can follow the scroller layout in the same commit.
  // It must not discard measured pressure for the same compact window.
  const layoutKey = [windowKey, fontScale, hasSecondaryActions].join(':');
  const measuredViewport = useRef<{
    layout: string;
    frame: ViewportMeasurement;
  } | null>(null);
  const gap = spacing?.layout === layoutKey ? spacing.gap : compactGroupGap;
  useImperativeHandle(observation, () => () => ({
    window: { width, height, fontScale },
    shell: shell ? { width: shell.width, height: shell.height } : null,
    viewport:
      measuredViewport.current?.layout === layoutKey
        ? measuredViewport.current.frame
        : null,
    compact,
    groupGap: compact ? gap : 24,
  }));
  const onTranscriptLayout = (viewport: ViewportMeasurement) => {
    // A laid-out scroller can legitimately collapse under layout pressure.
    // Yield chrome spacing even then; ignore only invalid or unlaid-out frames.
    if (
      !Number.isFinite(viewport.width) ||
      viewport.width <= 0 ||
      !Number.isFinite(viewport.height) ||
      viewport.height < 0
    )
      return;
    if (observation)
      measuredViewport.current = { layout: layoutKey, frame: viewport };
    if (!compact) return;
    const deficit = Math.round(viewport.preferredHeight - viewport.height);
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
    short,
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
    /** Holds the captions with what the call changed. */
    speechProps: active
      ? {
          style: [
            fixedVoiceCallStyles.speech,
            groupSpacing,
            short && fixedVoiceCallStyles.shortSpeech,
          ],
        }
      : {},
  };
}

/** Layout-only adjustments; transcript sizing and behavior stay with its own viewport. */
export const fixedVoiceCallStyles = StyleSheet.create({
  fixedContent: { flex: 1, padding: appSpacing.xxl, gap: appSpacing.xxl },
  compactContent: { padding: appSpacing.md },
  compactCenter: { minHeight: 0 },
  // Short safe height tightens the stack, never changes its visual or reading order.
  focus: {
    width: '100%',
    flexShrink: 0,
    flexDirection: 'column',
    alignItems: 'center',
    gap: appSpacing.xl,
  },
  compactFocus: { gap: appSpacing.sm },
  speech: {
    width: '100%',
    flexShrink: 1,
    minHeight: 0,
    alignItems: 'center',
    gap: appSpacing.xl,
  },
  // A short window has no height for both, so they share its width.
  shortSpeech: {
    flexDirection: 'row',
    alignItems: 'stretch',
    justifyContent: 'center',
  },
  compactActions: { gap: appSpacing.md },
  compactAction: { gap: appSpacing.xs },
  compactDisc: { width: 56, height: 56, borderRadius: appRadii.full },
});
