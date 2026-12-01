import { useSyncExternalStore } from 'react';
import {
  AppState,
  Platform,
  requireNativeComponent,
  StyleSheet,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { capturePhotoRouteGeneration } from './conversationPhotoRouteGeneration';

type DurableSession = Readonly<{ id: string; version: number }>;
export type PhotoMountedSession = DurableSession &
  Readonly<{ generation: string }>;
type Props = ViewProps & {
  readonly logicalGeneration: string;
  readonly durableSession?: DurableSession;
  readonly onDurableMount?: (
    event: NativeSyntheticEvent<PhotoMountedSession>,
  ) => void;
};

const NativeMount =
  Platform.OS === 'ios'
    ? requireNativeComponent<Props>('ConversationPhotoRouteMountView')
    : null;

const foreground = () => AppState.currentState === 'active';
function subscribeForeground(change: () => void) {
  const subscription = AppState.addEventListener('change', change);
  return () => subscription.remove();
}

export function useConversationPhotoForeground() {
  return useSyncExternalStore(subscribeForeground, foreground);
}

/** Native attachment is a separate positive check. This view carries no media,
 * makes no photo library or storage calls, and issues no receipt to JavaScript. */
export function ConversationPhotoNativeMount({
  durableSession,
  onDurableMount,
}: {
  readonly durableSession?: DurableSession;
  readonly onDurableMount?: (session: PhotoMountedSession) => void;
} = {}) {
  const active = useConversationPhotoForeground();
  const logicalGeneration = active ? capturePhotoRouteGeneration() : undefined;
  return NativeMount && logicalGeneration ? (
    <NativeMount
      logicalGeneration={logicalGeneration}
      durableSession={durableSession}
      onDurableMount={event => onDurableMount?.(event.nativeEvent)}
      style={StyleSheet.absoluteFill}
    />
  ) : null;
}
