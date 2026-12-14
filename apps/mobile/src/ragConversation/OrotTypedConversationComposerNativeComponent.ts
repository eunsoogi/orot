import type * as React from 'react';
import type {
  CodegenTypes,
  ColorValue,
  HostComponent,
  ViewProps,
} from 'react-native';
import { codegenNativeCommands, codegenNativeComponent } from 'react-native';

interface NativeProps extends ViewProps {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly actionLabel: string;
  readonly actionTestID: string;
  readonly draft: string;
  readonly typedDraftEligible: boolean;
  readonly graphBusy: boolean;
  readonly sendBackgroundColor?: ColorValue;
  readonly sendForegroundColor?: ColorValue;
  readonly onStockComposerPress?: CodegenTypes.DirectEventHandler<Readonly<{}>>;
}

type NativeView = HostComponent<NativeProps>;
interface NativeCommands {
  readonly connectSubmission: (viewRef: React.ElementRef<NativeView>) => void;
}
export const Commands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['connectSubmission'],
});

export default codegenNativeComponent<NativeProps>(
  'OrotTypedConversationComposer',
) as NativeView;
