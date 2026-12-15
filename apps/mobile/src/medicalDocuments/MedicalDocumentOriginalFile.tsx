import { useLayoutEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import type { SavedMedicalDocument } from './medicalDocumentImportService';
import {
  MedicalDocumentThumbnailHost,
  medicalDocumentViewerLifetime,
} from './MedicalDocumentThumbnailHost';
import { nextMedicalDocumentThumbnailRevision } from './medicalDocumentThumbnailOwnership';
import { medicalDocumentOriginalPhotoStyles as styles } from './MedicalDocumentOriginalPhotoLayout';
import { isSavedMedicalDocumentPreviewableFile } from './medicalDocumentFilePreviewFormat';

/** Attach a preview and viewer command only to the exact retained Records owner. */
export function MedicalDocumentOriginalFile({
  document,
  currentOwner,
  subscribeOwner,
}: {
  readonly document: SavedMedicalDocument;
  readonly currentOwner?: () => boolean;
  readonly subscribeOwner?: (
    changed: (withdraw?: boolean) => void,
  ) => () => void;
}) {
  const { id, contentHash, title } = document;
  const owner = useMemo(
    () => ({
      revision: nextMedicalDocumentThumbnailRevision(),
      id,
      contentHash,
      current: currentOwner,
    }),
    [id, contentHash, currentOwner],
  );
  const [preview, setPreview] = useState<{
    owner: typeof owner;
    available: boolean;
  }>();
  const [request, setRequest] = useState<{
    owner: typeof owner;
    nonce: number;
  }>();
  const supported = isSavedMedicalDocumentPreviewableFile(title);
  const eligible = Boolean(
    owner.current?.() === true && owner.contentHash && supported,
  );
  const [registeredOwner, setRegisteredOwner] = useState<typeof owner>();
  const lifetime = medicalDocumentViewerLifetime();
  const available =
    eligible &&
    registeredOwner === owner &&
    lifetime !== undefined &&
    subscribeOwner !== undefined &&
    preview?.owner === owner &&
    preview.available;
  useLayoutEffect(() => {
    if (!eligible || !lifetime || !subscribeOwner || !owner.contentHash)
      return undefined;
    const revision = String(owner.revision);
    let retained = true;
    const retire = () => {
      if (!retained) return;
      retained = false;
      lifetime.endViewerLifetime(revision);
    };
    if (!lifetime.beginViewerLifetime(revision, owner.id, owner.contentHash))
      return undefined;
    setRegisteredOwner(owner);
    const stop = subscribeOwner(withdraw => {
      if (withdraw || owner.current?.() !== true) retire();
    });
    if (owner.current?.() !== true) retire();
    return () => {
      stop();
      retire();
    };
  }, [eligible, lifetime, owner, subscribeOwner]);
  return (
    <View>
      <Pressable
        accessible={available}
        accessibilityRole="button"
        accessibilityLabel={t('medicalDocument.originalFile.open')}
        disabled={!available}
        onPress={() => {
          if (available && owner.current?.() === true)
            setRequest(previous => ({
              owner,
              nonce: (previous?.nonce ?? 0) + 1,
            }));
        }}
        style={styles.viewport}
        testID="medical-document-file-open"
      >
        <AppSymbol name="doc.text" color={appColors.primary} size={26} />
        {eligible && owner.contentHash ? (
          <MedicalDocumentThumbnailHost
            key={owner.revision}
            sourceId={owner.id}
            expectedContentHash={owner.contentHash}
            ownerRevision={owner.revision}
            viewerRequest={request?.owner === owner ? request.nonce : undefined}
            onPreviewState={value => {
              if (owner.current?.() === true)
                setPreview({ owner, available: value });
            }}
          />
        ) : null}
      </Pressable>
      {!eligible || (preview?.owner === owner && !available) ? (
        <AppText testID="medical-document-file-preview-unavailable">
          {t(
            supported
              ? 'medicalDocument.originalFile.unavailable'
              : 'medicalDocument.originalFile.unsupported',
          )}
        </AppText>
      ) : null}
    </View>
  );
}
