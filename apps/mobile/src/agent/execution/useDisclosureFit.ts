import { useCallback, useRef, useState } from 'react';
import type { HostInstance, LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSafeAreaHingeEdges } from '../../layout/safeAreaHingeEdges';
import { useAccessibilityFocus } from '../../layout/useAccessibilityFocus';
import { disclosurePageSpacing } from './InferenceDisclosureStyles';

const unmeasured = { window: 0, width: 0, body: 0, footer: 0 };

/**
 * Tells whether the consent page needs scrolling. The body and the footer are measured
 * at their own heights, which do not depend on the answer: switching the scroll owner on
 * or off keeps the column width, so the result cannot swing back and forth.
 */
export function useDisclosureFit() {
  const insets = useSafeAreaInsets();
  const hinge = useSafeAreaHingeEdges();
  const [size, setSize] = useState(unmeasured);
  const measure = useCallback(
    (next: Partial<typeof unmeasured>) =>
      setSize(current =>
        Object.entries(next).every(
          ([key, value]) => current[key as keyof typeof unmeasured] === value,
        )
          ? current
          : { ...current, ...next },
      ),
    [],
  );
  const top = hinge.top ? 0 : insets.top;
  const bottom = hinge.bottom ? 0 : insets.bottom;
  // The safe area already lifts the buttons; only a window without one needs its own space.
  const paddingBottom = Math.max(disclosurePageSpacing.bottom - bottom, 0);
  const content =
    disclosurePageSpacing.top +
    size.body +
    disclosurePageSpacing.gap +
    size.footer +
    paddingBottom;
  return {
    // Native layout rounds to pixels, so half a point is not an overflow.
    overflow: size.window > 0 && content > size.window - top - bottom + 0.5,
    paddingBottom,
    columnWidth: size.width,
    onWindowLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
      measure({ window: layout.height }),
    onBodyLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
      measure({ body: layout.height, width: layout.width }),
    onFooterLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
      measure({ footer: layout.height }),
  };
}

/**
 * Which rows are open. The state lives above the scroll owner, because opening a row can
 * mount the page again inside a scroll view. VoiceOver then returns to that row.
 */
export function useOpenDisclosures(overflow: boolean) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [pressed, setPressed] = useState<{ id: string; overflow: boolean }>();
  const remounted = pressed && pressed.overflow !== overflow;
  const focus = useAccessibilityFocus<HostInstance>(
    remounted ? pressed.id : null,
  );
  const latest = useRef(overflow);
  latest.current = overflow;
  const set = useCallback(
    (id: string, value: boolean) =>
      setOpen(current => {
        if (current.has(id) === value) return current;
        const next = new Set(current);
        if (value) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  return {
    set,
    fold: (id: string) => ({
      expanded: open.has(id),
      onToggle: () => {
        setPressed({ id, overflow: latest.current });
        set(id, !open.has(id));
      },
      ref: pressed?.id === id ? focus : undefined,
    }),
  };
}
