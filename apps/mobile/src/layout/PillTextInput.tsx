import type { ComponentRef, ReactNode, Ref } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type TextInputProps,
  type TextStyle,
  type ViewProps,
} from 'react-native';
import { appColors } from './appColors';
import { appRadii } from './appRadii';
import { appSpacing } from './appSpacing';
import { appFontSizes, appLineHeights } from './appTypography';

export const pillTextInputMinimumHeight = 44;
const nativeFontEditingStyle = {
  minHeight: pillTextInputMinimumHeight,
  color: appColors.text,
} satisfies TextStyle;
export const pillTextEditingStyle = {
  ...nativeFontEditingStyle,
  fontSize: appFontSizes.body,
} satisfies TextStyle;

type EditingInputProps = TextInputProps & {
  readonly inputRef?: Ref<ComponentRef<typeof TextInput>>;
  /** Retain the platform's inherited font size without adding a style key. */
  readonly inheritNativeFontSize?: boolean;
};

/** The native editing surface only. Its parent owns paint and action layout. */
export function PillTextEditingInput({
  inputRef,
  inheritNativeFontSize = false,
  style,
  ...input
}: EditingInputProps) {
  return (
    <TextInput
      {...input}
      ref={inputRef}
      style={[
        inheritNativeFontSize ? nativeFontEditingStyle : pillTextEditingStyle,
        style,
      ]}
    />
  );
}

type ShellProps = {
  readonly leading?: ReactNode;
  readonly tone?: 'surface' | 'background';
  readonly focused?: boolean;
  readonly containerTestID?: string;
  readonly standaloneSingleLine?: boolean;
};

type PillTextInputProps = Omit<TextInputProps, 'style'> &
  ShellProps & {
    readonly inputTypography?: Pick<
      TextStyle,
      'fontSize' | 'fontWeight' | 'textAlign'
    >;
    readonly inputRef?: EditingInputProps['inputRef'];
    readonly multilineMinHeight?: number;
    readonly multilineMaxHeight?: number;
  };

/** Keep specialized native editors and their measurements inside the same visual field. */
export function PillTextInputShell({
  leading,
  tone = 'surface',
  focused = false,
  containerTestID,
  standaloneSingleLine = false,
  children,
  nativeGlass,
}: ShellProps & {
  readonly children: ReactNode;
  /** Keep the caller's passive native material and layout owner on one host. */
  readonly nativeGlass?: { readonly onLayout: ViewProps['onLayout'] };
}) {
  if (nativeGlass)
    return (
      <View
        style={styles.glassField}
        testID={containerTestID}
        onLayout={nativeGlass.onLayout}
      >
        {children}
      </View>
    );
  return (
    <View
      style={[
        styles.field,
        standaloneSingleLine && styles.singleLineShell,
        tone === 'background' && styles.backgroundField,
        focused && styles.focused,
      ]}
      testID={containerTestID}
    >
      {focused ? <View pointerEvents="none" style={styles.focusMark} /> : null}
      {leading}
      {children}
    </View>
  );
}

/** One borderless input shell without changing its native editing, ref, or keyboard. */
export function PillTextInput({
  leading,
  tone,
  focused,
  inputTypography,
  containerTestID,
  inputRef,
  multilineMinHeight,
  multilineMaxHeight,
  ...input
}: PillTextInputProps) {
  const minimum =
    multilineMinHeight === undefined || !Number.isFinite(multilineMinHeight)
      ? pillTextInputMinimumHeight
      : Math.max(pillTextInputMinimumHeight, multilineMinHeight);
  const maximum =
    multilineMaxHeight === undefined || !Number.isFinite(multilineMaxHeight)
      ? undefined
      : Math.max(minimum, multilineMaxHeight);
  return (
    <PillTextInputShell
      leading={leading}
      tone={tone}
      focused={focused}
      containerTestID={containerTestID}
      standaloneSingleLine={!input.multiline}
    >
      <PillTextEditingInput
        {...input}
        inputRef={inputRef}
        style={[
          styles.input,
          input.multiline ? styles.multiline : styles.singleLine,
          input.multiline && { minHeight: minimum, maxHeight: maximum },
          inputTypography,
        ]}
      />
    </PillTextInputShell>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    minHeight: pillTextInputMinimumHeight,
    paddingHorizontal: appSpacing.md,
  },
  // A material-backed multiline field clips existing glass and action siblings;
  // it never inherits the filled row's padding, tint, or single-line metrics.
  glassField: {
    position: 'relative',
    borderWidth: 0,
    borderRadius: appRadii.glass,
    overflow: 'hidden',
  },
  backgroundField: { backgroundColor: appColors.background },
  focused: { backgroundColor: appColors.primarySoft },
  // Native caret remains in the input; this mark does not intercept touches or
  // change the layout of the input or its accessories.
  focusMark: {
    position: 'absolute',
    start: 8,
    width: 2,
    height: 16,
    borderRadius: appRadii.full,
    backgroundColor: appColors.primaryText,
  },
  input: {
    flex: 1,
    minWidth: 0,
  },
  singleLineShell: { paddingHorizontal: appSpacing.lg },
  // UIKit centres its native one-line font metrics. Do not force the app's
  // static line height or add an extra native inset inside the pill spacing.
  singleLine: { padding: 0 },
  multiline: {
    lineHeight: appLineHeights.body,
    textAlignVertical: 'top',
    paddingVertical: appSpacing.compact,
  },
});
