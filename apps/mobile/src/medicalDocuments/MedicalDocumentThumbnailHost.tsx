import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  UIManager,
  type ViewProps,
} from 'react-native';

type ThumbnailIdentity = Readonly<{
  sourceId: string;
  expectedContentHash: string;
  protectionGeneration: string;
}>;

type CatalogThumbnail = ThumbnailIdentity & {
  readonly ownerRevision: number;
  readonly allowRead?: boolean;
};
type NativeThumbnailProps = ViewProps & {
  readonly allowRead: boolean;
  readonly source: ThumbnailIdentity & { readonly ownerRevision: string };
};
const nativeName = 'MedicalDocumentThumbnailView';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const sha256 = /^sha256:[a-f0-9]{64}$/u;
let NativeThumbnail:
  ReturnType<typeof requireNativeComponent<NativeThumbnailProps>> | undefined;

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
  protectionGeneration,
}: CatalogThumbnail) {
  if (
    !uuid.test(sourceId) ||
    !sha256.test(expectedContentHash) ||
    !uuid.test(protectionGeneration) ||
    !Number.isSafeInteger(ownerRevision) ||
    ownerRevision <= 0
  )
    return null;
  const Native = configuredNativeThumbnail();
  if (!Native) return null;
  return (
    <Native
      allowRead={allowRead}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      source={{
        sourceId,
        expectedContentHash,
        ownerRevision: String(ownerRevision),
        protectionGeneration,
      }}
      style={StyleSheet.absoluteFill}
    />
  );
}
