import {
  Platform,
  requireNativeComponent,
  UIManager,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

type Coverage = { kind: string; generation: number };
type NativeProps = ViewProps & {
  presentationGeneration?: number;
  retireOnWindowRebind?: boolean;
  parkOnSameWindowDetach?: boolean;
  onRecordsCoverage(event: NativeSyntheticEvent<Coverage>): void;
};

const name = 'AppointmentPreparationSnapshotSurface';
const Surface =
  Platform.OS === 'ios' && UIManager.hasViewManagerConfig?.(name)
    ? requireNativeComponent<NativeProps>(name)
    : null;

export const hasAppointmentPreparationSnapshotSurface = Surface !== null;

/** The native cover is installed only when UIKit reports protected-data loss. */
export function AppointmentPreparationSnapshotSurface({
  onLocalized,
  onBound,
  presentationGeneration,
  onDetached,
  retireOnWindowRebind,
  parkOnSameWindowDetach,
  ...props
}: ViewProps & {
  onLocalized(generation: number): void;
  onBound?(generation: number): void;
  onDetached?(generation: number): void;
  retireOnWindowRebind?: boolean;
  parkOnSameWindowDetach?: boolean;
  presentationGeneration?: number;
}) {
  if (!Surface) return <View {...props} />;
  return (
    <Surface
      {...props}
      presentationGeneration={presentationGeneration}
      retireOnWindowRebind={retireOnWindowRebind}
      parkOnSameWindowDetach={parkOnSameWindowDetach}
      onRecordsCoverage={({ nativeEvent: { kind, generation } }) => {
        // Only a fresh read started after this exact active generation may
        // reveal the native surface. Covered/detached deliveries cannot ack.
        if (!Number.isSafeInteger(generation) || generation <= 0) return;
        if (kind === 'bound') onBound?.(generation);
        if (kind === 'localized') onLocalized(generation);
        if (kind === 'detached') onDetached?.(generation);
      }}
    />
  );
}
