import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  UIManager,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { optionalNativeModule } from '../native/requireNativeModule';

type ThumbnailIdentity = Readonly<{
  sourceId: string;
  expectedContentHash: string;
}>;

type CatalogThumbnail = ThumbnailIdentity & {
  readonly ownerRevision: number;
  readonly allowRead?: boolean;
  readonly viewerRequest?: number;
  readonly onPreviewState?: (available: boolean) => void;
};
type NativeThumbnailProps = ViewProps & {
  readonly allowRead: boolean;
  readonly viewerRequest?: number;
  readonly onPreviewState?: (
    event: NativeSyntheticEvent<{ available: boolean }>,
  ) => void;
  readonly source: ThumbnailIdentity & { readonly ownerRevision: string };
};
const nativeName = 'MedicalDocumentThumbnailView';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const sha256 = /^sha256:[a-f0-9]{64}$/u;
let NativeThumbnail:
  ReturnType<typeof requireNativeComponent<NativeThumbnailProps>> | undefined;

type ViewerLifetime = {
  beginViewerLifetime: (
    revision: string,
    sourceId: string,
    hash: string,
  ) => boolean;
  endViewerLifetime: (revision: string) => boolean;
};

export function medicalDocumentViewerLifetime(): ViewerLifetime | undefined {
  const native = optionalNativeModule<ViewerLifetime>(nativeName);
  return Platform.OS === 'ios' &&
    typeof native?.beginViewerLifetime === 'function' &&
    typeof native.endViewerLifetime === 'function'
    ? native
    : undefined;
}

function configuredNativeThumbnail() {
  if (Platform.OS !== 'ios') return undefined;
  try {
    if (!UIManager.getViewManagerConfig(nativeName)) return undefined;
    NativeThumbnail ??=
      requireNativeComponent<NativeThumbnailProps>(nativeName);
    return NativeThumbnail;
  } catch {
    return undefined;
  }
}

/** Mount only after the exact protected catalog-row and viewport owner admitted
 * this tile. This view never returns a pixel, path or URI to the JavaScript host. */
export function MedicalDocumentThumbnailHost({
  sourceId,
  allowRead = true,
  expectedContentHash,
  ownerRevision,
  viewerRequest,
  onPreviewState,
}: CatalogThumbnail) {
  if (
    !uuid.test(sourceId) ||
    !sha256.test(expectedContentHash) ||
    !Number.isSafeInteger(ownerRevision) ||
    ownerRevision <= 0
  )
    return null;
  const Native = configuredNativeThumbnail();
  if (!Native) return null;
  return (
    <Native
      allowRead={allowRead}
      {...(viewerRequest !== undefined ? { viewerRequest } : {})}
      {...(onPreviewState
        ? {
            onPreviewState: (
              event: NativeSyntheticEvent<{ available: boolean }>,
            ) => onPreviewState(event.nativeEvent.available === true),
          }
        : {})}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      testID={
        onPreviewState ? 'medical-document-native-file-preview' : undefined
      }
      source={{
        sourceId,
        expectedContentHash,
        ownerRevision: String(ownerRevision),
      }}
      style={StyleSheet.absoluteFill}
    />
  );
}
