import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import {
  I18nManager,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { formatDateTime, t } from '../i18n';
import { AppText } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { MeasuredCatalogRow } from './MeasuredCatalogRow';
import { MedicalDocumentThumbnailHost } from './MedicalDocumentThumbnailHost';
import {
  nextMedicalDocumentThumbnailRevision,
  type MedicalDocumentThumbnailScope,
} from './medicalDocumentThumbnailOwnership';
import { isSavedMedicalDocumentPhoto } from './medicalDocumentOriginalPhotoUtils';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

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
  thumbnailScope,
  viewport,
  renderCellAccessory,
}: {
  readonly documents: readonly MedicalDocumentSourceRecord[];
  readonly disabled: boolean;
  readonly onOpenDocument: (sourceId: string) => void;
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
                photo &&
                visible &&
                document.contentHash &&
                admitted?.scope.admits(document) ? (
                  <MedicalDocumentThumbnailHost
                    allowRead={!disabled}
                    sourceId={document.id}
                    expectedContentHash={document.contentHash}
                    ownerRevision={admitted.revision}
                  />
                ) : null;
              const symbol = (
                <AppSymbol
                  name={photo ? 'photo' : 'doc.text'}
                  color={appColors.primary}
                  size={26}
                />
              );
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${title}, ${t('medicalDocument.source.importedAt', { date })}`}
                  disabled={disabled}
                  key={document.id}
                  onPress={() => onOpenDocument(document.id)}
                  testID={`medical-document-source-${index}`}
                  style={[
                    styles.tile,
                    largeText
                      ? [styles.readingTile, { width: side }]
                      : { width: side, height: side },
                  ]}
                >
                  {largeText ? (
                    <View style={styles.preview}>
                      {symbol}
                      {thumbnail}
                    </View>
                  ) : (
                    symbol
                  )}
                  <AppText
                    allowFontScaling
                    style={[styles.title, largeText && styles.readingTitle]}
                    numberOfLines={largeText ? undefined : 2}
                  >
                    {title}
                  </AppText>
                  {!largeText && thumbnail}
                </Pressable>
              );
            };
            if (largeText)
              return (
                <MeasuredCatalogRow
                  key={`${document.id}:${index}:${mode}`}
                  viewport={viewport}
                >
                  {visible => (
                    <>
                      {renderTile(visible)}
                      {accessory}
                    </>
                  )}
                </MeasuredCatalogRow>
              );
            const tile = renderTile(inViewport);
            return accessory == null ? (
              tile
            ) : (
              <View key={document.id} style={{ width: side, height: side }}>
                {tile}
                {accessory}
              </View>
            );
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
  tile: {
    backgroundColor: appColors.surface,
    justifyContent: 'center',
    alignItems: 'center',
    gap: appSpacing.tight,
    paddingHorizontal: appSpacing.tight,
    overflow: 'hidden',
  },
  readingTile: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.md,
    gap: appSpacing.md,
  },
  preview: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  readingTitle: { flex: 1, textAlign: 'auto' },
  title: {
    textAlign: 'center',
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
});
