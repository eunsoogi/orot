import type { HostComponent, ViewProps } from 'react-native';
import { codegenNativeCommands, codegenNativeComponent } from 'react-native';
import type * as React from 'react';

interface NativeProps extends ViewProps {
  /** Route visibility may veto the native owner; it cannot grant or approve. */
  readonly active: boolean;
}
interface NativeCommands {
  readonly connectWriter: (
    viewRef: React.ElementRef<HostComponent<NativeProps>>,
  ) => void;
}

export const Commands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['connectWriter'],
});

export default codegenNativeComponent<NativeProps>(
  'OrotTypedMedGemmaSettings',
) as HostComponent<NativeProps>;
