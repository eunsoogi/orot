import { useSyncExternalStore } from 'react';
import {
  AppState,
  Platform,
  requireNativeComponent,
  StyleSheet,
  type ViewProps,
} from 'react-native';
import { capturePhotoRouteGeneration } from './conversationPhotoRouteGeneration';

type Props = ViewProps & { readonly logicalGeneration: string };

const NativeMount =
  Platform.OS === 'ios'
    ? requireNativeComponent<Props>('ConversationPhotoRouteMountView')
    : null;

const foreground = () => AppState.currentState === 'active';
function subscribeForeground(change: () => void) {
  const subscription = AppState.addEventListener('change', change);
  return () => subscription.remove();
}

/** Native attachment is a separate positive check. This view carries no media,
 * makes no photo library or storage calls, and issues no receipt to JavaScript. */
export function ConversationPhotoNativeMount() {
  const active = useSyncExternalStore(subscribeForeground, foreground);
  const logicalGeneration = active ? capturePhotoRouteGeneration() : undefined;
  return NativeMount && logicalGeneration ? (
    <NativeMount
      logicalGeneration={logicalGeneration}
      style={StyleSheet.absoluteFill}
    />
  ) : null;
}
