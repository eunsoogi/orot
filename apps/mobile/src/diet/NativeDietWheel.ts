import {
  Platform,
  requireNativeComponent,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

type WheelEvent = NativeSyntheticEvent<{ index: number }>;

interface NativeDietWheelProps extends ViewProps {
  readonly labels: readonly string[];
  readonly initialIndex: number;
  readonly inlineDisplay?: boolean;
  readonly wheelLabel: string;
  readonly confirmationRequested?: boolean;
  readonly onConfirmSelection?: (event: WheelEvent) => void;
  readonly onChangeSelection?: (event: WheelEvent) => void;
}

// Existing iOS UIKit picker; the party picker still uses explicit confirmation.
export const NativeDietWheel =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeDietWheelProps>('DietPartyWheel')
    : null;
