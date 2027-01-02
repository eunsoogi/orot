import {
  requireNativeComponent,
  StyleSheet,
  type ColorValue,
  type ViewProps,
} from 'react-native';

type Decoration =
  | { readonly kind: 'brand' }
  | {
      readonly kind: 'startupHalo';
      readonly color: ColorValue;
      readonly dark: boolean;
    }
  | {
      readonly kind: 'conversationFade';
      readonly color: ColorValue;
      readonly edge: 'top' | 'bottom';
      readonly stops: readonly [0.98, 0.78, 0.6];
    }
  | {
      readonly kind: 'progressRing';
      readonly color: ColorValue;
      readonly track: ColorValue;
      readonly fraction: number;
      readonly rounded: boolean;
    }
  | { readonly kind: 'calendar'; readonly color: ColorValue }
  | {
      readonly kind: 'replyTail';
      readonly color: ColorValue;
      readonly track: ColorValue;
    }
  | {
      readonly kind: 'horizontalGuides';
      readonly color: ColorValue;
      readonly guides: readonly {
        readonly y: number;
        readonly relative: boolean;
        readonly dash?: readonly number[];
      }[];
    };

const NativeDecoration = requireNativeComponent<
  ViewProps & {
    readonly decoration: object;
    readonly inkColor?: ColorValue;
    readonly trackColor?: ColorValue;
  }
>('AppHealthDecoration');

/** App-owned decorative drawing; the surrounding React view remains the accessibility owner. */
export function HealthDecoration({
  decoration,
  ...props
}: ViewProps & { readonly decoration: Decoration }) {
  // Top-level native UIColor properties use React Native's standard color processing.
  const inkColor = 'color' in decoration ? decoration.color : undefined;
  const trackColor = 'track' in decoration ? decoration.track : undefined;
  const geometry = Object.fromEntries(
    Object.entries(decoration).filter(
      ([key]) => key !== 'color' && key !== 'track',
    ),
  );
  return (
    <NativeDecoration
      {...props}
      decoration={geometry}
      inkColor={inkColor}
      trackColor={trackColor}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

export const decorationFill = StyleSheet.absoluteFill;
