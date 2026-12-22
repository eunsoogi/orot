import { Platform, View, type ViewProps } from 'react-native';
import NativeReadingOrder from '../calendar/OrotReadingOrderNativeComponent';

/**
 * A plain container whose children VoiceOver reads in the order they are written.
 * UIKit orders ordinary views by their frames, and a long text editor scrolled off
 * screen has none, so it can be read after the controls that follow it.
 */
export function ReadingOrderView(props: ViewProps) {
  return Platform.OS === 'ios' ? (
    <NativeReadingOrder {...props} />
  ) : (
    <View {...props} />
  );
}
