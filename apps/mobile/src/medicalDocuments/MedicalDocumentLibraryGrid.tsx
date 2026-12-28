import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  I18nManager,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { formatDateTime, t } from '../i18n';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { MeasuredCatalogRow } from './MeasuredCatalogRow';
import { MedicalDocumentLibraryTile } from './MedicalDocumentLibraryTile';
import { MedicalDocumentThumbnailHost } from './MedicalDocumentThumbnailHost';
import {
  nextMedicalDocumentThumbnailRevision,
  type MedicalDocumentThumbnailScope,
} from './medicalDocumentThumbnailOwnership';
import { isSavedMedicalDocumentPhoto } from './medicalDocumentOriginalPhotoUtils';
import { isDeletionStopped } from '../storage/stoppedSourceDeletions';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';

const gap = StyleSheet.hairlineWidth;

function containedColumns(width: number, scale: number) {
  const preferred = width < 340 ? 2 : width < 720 ? 3 : width < 980 ? 4 : 5;
  return Math.max(2, preferred - (scale >= 1.6 ? 1 : 0));
}

/** Restores exact metadata tiles, never the original bits or OCR from catalog paint. */
export function MedicalDocumentLibraryGrid({
  documents,
  disabled,
  onOpenDocument,
  onDeleteDocument,
  thumbnailScope,
  viewport,
  renderCellAccessory,
}: {
  readonly documents: readonly MedicalDocumentSourceRecord[];
  readonly disabled: boolean;
  readonly onOpenDocument: (sourceId: string) => void;
  readonly onDeleteDocument?: (document: MedicalDocumentSourceRecord) => void;
  readonly thumbnailScope?: MedicalDocumentThumbnailScope;
  readonly viewport: Readonly<{
    height: number;
    y: number;
  }>;
  /** Reserved for separately admitted explicit actions; never wired from a gesture alone. */
  readonly renderCellAccessory?: (
    row: MedicalDocumentSourceRecord,
  ) => ReactNode;
}) {
  const { width: windowWidth, fontScale, scale } = useWindowDimensions();
  const frame = useNavigationContentFrame()?.availableContentFrame;
  const widthKey = frame?.width ?? windowWidth;
  const [measurement, setMeasurement] = useState<{
    key: number;
    width: number;
  }>();
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const available =
    measurement?.key === widthKey ? measurement.width : widthKey;
  const largeText = fontScale >= 2;
  const columns = largeText ? 1 : containedColumns(available, fontScale);
  const side =
    Math.floor(((available - gap * (columns - 1)) / columns) * scale) / scale;
  const mode = `${fontScale}:${available}:${columns}:${side}:${viewport.height}`;
  const [pin, setPin] = useState<{
    scope: MedicalDocumentThumbnailScope;
    mode: string;
    revision: number;
  }>();
  useEffect(() => {
    if (disabled) setRevealedId(null);
  }, [disabled]);
  useEffect(() => {
    setRevealedId(current =>
      current && documents.some(document => document.id === current)
        ? current
        : null,
    );
  }, [documents]);
  useLayoutEffect(() => {
    if (thumbnailScope && viewport.height > 0 && side > 0)
      setPin({
        scope: thumbnailScope,
        mode,
        revision: nextMedicalDocumentThumbnailRevision(),
      });
    else setPin(undefined);
  }, [thumbnailScope, mode, side, viewport.height]);
  const admitted =
    pin && pin.scope === thumbnailScope && pin.mode === mode ? pin : undefined;
  // A scroll tick only changes viewport admission, not title/date formatting
  // for every retained catalog row.
  const tiles = useMemo(
    () =>
      documents.map(document => ({
        document,
        title: document.title ?? t('medicalDocument.source.untitled'),
        date: formatDateTime(new Date(document.ingestedAt)),
        photo: isSavedMedicalDocumentPhoto(document.title),
      })),
    [documents],
  );
  return (
    <View
      style={styles.grid}
      testID="medical-document-catalog-grid"
      onLayout={({
        nativeEvent: {
          layout: { width },
        },
      }) => {
        if (Number.isFinite(width) && width > gap)
          setMeasurement(previous =>
            previous?.key === widthKey && previous.width === width
              ? previous
              : { key: widthKey, width },
          );
      }}
    >
      {side > 0
        ? tiles.map(({ document, title, date, photo }, index) => {
            const top = Math.floor(index / columns) * (side + gap);
            const inViewport =
              top < viewport.y + viewport.height && top + side > viewport.y;
            const accessory = renderCellAccessory?.(document);
            const renderTile = (visible: boolean) => {
              const thumbnail =
                visible &&
                !isDeletionStopped(document) &&
                document.contentHash &&
                admitted?.scope.admits(document) ? (
                  <MedicalDocumentThumbnailHost
                    allowRead={!disabled}
                    sourceId={document.id}
                    expectedContentHash={document.contentHash}
                    ownerRevision={admitted.revision}
                  />
                ) : null;
              return (
                <MedicalDocumentLibraryTile
                  key={document.id}
                  document={document}
                  index={index}
                  title={title}
                  date={date}
                  photo={photo}
                  side={side}
                  largeText={largeText}
                  disabled={disabled}
                  thumbnail={thumbnail}
                  accessory={accessory}
                  revealed={revealedId === document.id}
                  onRevealedChange={open =>
                    setRevealedId(current =>
                      open
                        ? document.id
                        : current === document.id
                          ? null
                          : current,
                    )
                  }
                  onOpen={() => onOpenDocument(document.id)}
                  onDelete={
                    onDeleteDocument
                      ? () => {
                          setRevealedId(null);
                          onDeleteDocument(document);
                        }
                      : undefined
                  }
                />
              );
            };
            if (largeText)
              return (
                <MeasuredCatalogRow
                  key={`${document.id}:${index}:${mode}`}
                  viewport={viewport}
                >
                  {visible => renderTile(visible)}
                </MeasuredCatalogRow>
              );
            return renderTile(inViewport);
          })
        : null}
    </View>
  );
}
const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    overflow: 'hidden',
    gap,
    direction: I18nManager.isRTL ? 'rtl' : 'ltr',
  },
});
