import { LayoutAnimation, type KeyboardEvent } from 'react-native';

export type KeyboardTiming = Pick<KeyboardEvent, 'duration' | 'easing'>;

// A missed hide carries no event. Until this host observes a real local hide,
// use the standard keyboard timing for its release.
export const defaultKeyboardHideTiming: KeyboardTiming = {
  duration: 250,
  easing: 'keyboard',
};

export function animateDockedKeyboardPadding(timing?: KeyboardTiming | null) {
  if (!timing?.duration) return;
  const duration = Math.max(10, timing.duration);
  LayoutAnimation.configureNext({
    duration,
    update: {
      duration,
      type:
        (timing.easing && LayoutAnimation.Types[timing.easing]) ||
        LayoutAnimation.Types.keyboard,
    },
  });
}
