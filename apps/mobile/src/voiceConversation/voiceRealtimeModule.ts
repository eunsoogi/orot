import { Platform, type NativeModules } from 'react-native';
import { optionalNativeModule } from '../native/requireNativeModule';

/** Availability only: callers still check the specific native exports they use. */
export function optionalVoiceRealtimeModule() {
  return Platform.OS === 'ios'
    ? optionalNativeModule<(typeof NativeModules)[string]>(
        'VoiceRealtimeModule',
      )
    : undefined;
}
