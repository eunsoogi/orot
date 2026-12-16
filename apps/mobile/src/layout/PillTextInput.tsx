import type { ComponentRef, ReactNode, Ref } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type TextInputProps,
  type TextStyle,
} from 'react-native';
import { appColors } from './appColors';
import { appRadii } from './appRadii';
import { appSpacing } from './appSpacing';
import { appTypography } from './appTypography';

type PillTextInputProps = Omit<TextInputProps, 'style'> & {
  readonly leading?: ReactNode;
  readonly tone?: 'surface' | 'background';
  readonly inputTypography?: Pick<
    TextStyle,
    'fontSize' | 'fontWeight' | 'textAlign'
  >;
  readonly containerTestID?: string;
  readonly inputRef?: Ref<ComponentRef<typeof TextInput>>;
};

/** Share the existing borderless Food Search field with ordinary text inputs. */
export function PillTextInput({
  leading,
  tone = 'surface',
  inputTypography,
  containerTestID,
  inputRef,
  ...input
}: PillTextInputProps) {
  return (
    <View
      style={[styles.field, tone === 'background' && styles.backgroundField]}
      testID={containerTestID}
    >
      {leading}
      <TextInput
        {...input}
        ref={inputRef}
        style={[styles.input, inputTypography]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
  },
  backgroundField: { backgroundColor: appColors.background },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: appColors.text,
    ...appTypography.body,
  },
});
