import { Image, Pressable } from 'react-native';
import { t } from '../i18n';
import { medicalDocumentOriginalPhotoStyles as styles } from './MedicalDocumentOriginalPhotoLayout';

/** The image fills the card's hit surface; an undecoded original cannot open. */
export function MedicalDocumentPhotoViewport({
  photoURI,
  imageReady,
  onLoad,
  onError,
  onOpen,
}: {
  readonly photoURI: string;
  readonly imageReady: boolean;
  readonly onLoad: () => void;
  readonly onError: () => void;
  readonly onOpen?: () => void;
}) {
  return (
    <Pressable
      accessible={false}
      onPress={onOpen}
      style={styles.viewport}
      testID="medical-document-photo-open-fullscreen"
    >
      <Image
        accessibilityActions={
          onOpen
            ? [
                {
                  name: 'activate',
                  label: t('medicalDocument.source.original.openFullScreen'),
                },
              ]
            : undefined
        }
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'activate') onOpen?.();
        }}
        accessible={imageReady}
        accessibilityLabel={
          imageReady
            ? t('medicalDocument.source.original.accessibilityLabel')
            : undefined
        }
        accessibilityRole="image"
        onError={onError}
        onLoad={onLoad}
        resizeMode="cover"
        source={{ uri: photoURI }}
        style={styles.image}
        testID={
          imageReady
            ? 'medical-document-source-original-image'
            : 'medical-document-source-original-image-loading'
        }
      />
    </Pressable>
  );
}
