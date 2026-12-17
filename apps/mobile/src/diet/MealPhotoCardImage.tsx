import {
  Image,
  requireNativeComponent,
  StyleSheet,
  type ViewProps,
} from 'react-native';

export type DecodedMealCardRequest = {
  readonly id: string;
  readonly scope: string;
  readonly decodePolicy?: 'cached-only' | 'measured';
};
interface NativeProps extends ViewProps {
  readonly request: DecodedMealCardRequest & { readonly stamp: string };
  readonly onDecodeFailure: () => void;
  readonly onDecodeReady?: () => void;
}

const NativeCardImage =
  requireNativeComponent<NativeProps>('MealPhotoCardImage');

/** Full-size display/export never use this card-only decoded cache. */
export function MealPhotoDecodedAsset({
  card,
  stamped,
  uri,
  reload,
  resizeMode,
  testID,
  ready,
  failed,
}: {
  readonly card?: DecodedMealCardRequest;
  readonly stamped?: string;
  readonly uri: string;
  readonly reload: boolean;
  readonly resizeMode: 'cover' | 'contain';
  readonly testID?: string;
  readonly ready?: () => void;
  readonly failed: () => void;
}) {
  return card && stamped ? (
    <NativeCardImage
      request={{
        ...card,
        stamp: stamped,
        decodePolicy: card.decodePolicy ?? 'measured',
      }}
      onDecodeFailure={failed}
      onDecodeReady={ready}
      style={StyleSheet.absoluteFill}
      testID={testID ?? 'diet-meal-photo-card-asset'}
    />
  ) : (
    <Image
      testID={testID}
      accessibilityIgnoresInvertColors
      onLoad={ready}
      onError={failed}
      resizeMode={resizeMode}
      source={reload ? { uri, cache: 'reload' } : { uri }}
      style={StyleSheet.absoluteFill}
    />
  );
}
