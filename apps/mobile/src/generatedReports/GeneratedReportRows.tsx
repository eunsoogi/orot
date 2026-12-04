import { formatDateTime, t } from '../i18n';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { AppointmentPreparationSnapshotSurface } from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import {
  MaterialLibraryRow,
  MaterialLibraryRows,
  MaterialLibraryScreen,
} from '../layout/MaterialLibraryRows';
import { generatedReportCopy as copy } from './text';
import type { GeneratedReportRow } from './types';
import { GeneratedReportCatalogRemoval } from './GeneratedReportCatalogRemoval';
import { generatedReportBrowserStyles as styles } from './generatedReportBrowserStyles';

export type GeneratedReportPagination =
  'idle' | 'ready' | 'loading' | 'failed' | 'complete';

/** The list publishes metadata only; opening a row is the protected content read. */
export function GeneratedReportRows({
  rows,
  blocked = false,
  pagination,
  onOpen,
  onMore,
  onRemove,
}: {
  readonly rows: readonly GeneratedReportRow[];
  readonly blocked?: boolean;
  readonly pagination: GeneratedReportPagination;
  readonly onOpen: (row: GeneratedReportRow) => void;
  readonly onRemove?: (row: GeneratedReportRow) => void;
  readonly onMore: () => void;
}) {
  const [openKey, setOpenKey] = useState<string>();
  return (
    <>
      {rows.length === 0 ? (
        <AppText>{copy.empty}</AppText>
      ) : (
        <MaterialLibraryRows rowOwnedPaint testID="generated-report-rows">
          {rows.map((row, index) => (
            <GeneratedReportCatalogRemoval
              key={row.key}
              row={row}
              divider={index + 1 < rows.length}
              remove={onRemove}
              disabled={blocked}
              revealed={openKey === row.key}
              onReveal={open => {
                setOpenKey(current =>
                  open ? row.key : current === row.key ? undefined : current,
                );
              }}
            >
              {(insideSwipeFace, requestRemove) => (
                <MaterialLibraryRow
                  insideSwipeFace={insideSwipeFace}
                  disabled={blocked}
                  testID={`generated-report-${row.key}`}
                  divider={index + 1 < rows.length}
                  accessibilityActions={
                    requestRemove
                      ? [
                          {
                            name: 'remove-catalog-material',
                            label: copy.catalogRemove,
                          },
                        ]
                      : undefined
                  }
                  onAccessibilityAction={
                    requestRemove
                      ? event => {
                          if (
                            event.nativeEvent.actionName ===
                            'remove-catalog-material'
                          )
                            requestRemove();
                        }
                      : undefined
                  }
                  title={copy[row.kind]}
                  summary={`${formatDateTime(new Date(row.createdAt))}${row.unavailable ? ' · ' + copy.unavailable : ''}`}
                  onPress={() => {
                    setOpenKey(undefined);
                    onOpen(row);
                  }}
                />
              )}
            </GeneratedReportCatalogRemoval>
          ))}
        </MaterialLibraryRows>
      )}
      {pagination !== 'idle' && (
        <View style={styles.pagination}>
          {pagination === 'failed' && (
            <AppText accessibilityRole="alert">{copy.moreFailed}</AppText>
          )}
          {pagination === 'complete' ? (
            <AppText accessibilityLiveRegion="polite">
              {copy.moreComplete}
            </AppText>
          ) : (
            <AppButton
              title={
                pagination === 'loading'
                  ? copy.moreLoading
                  : pagination === 'failed'
                    ? copy.moreRetry
                    : copy.more
              }
              busy={pagination === 'loading'}
              disabled={blocked}
              onPress={() => {
                onMore();
              }}
            />
          )}
        </View>
      )}
    </>
  );
}

/** Destination headings sit outside their metadata list; the detail keeps its reader surface. */
export function GeneratedReportFrame({
  selected,
  destination,
  children,
  onProtectionLost,
}: {
  readonly selected: boolean;
  readonly destination: boolean;
  readonly children: ReactNode;
  readonly onProtectionLost?: () => void;
}) {
  const [coverage, setCoverage] = useState<number>();
  const library = destination && !selected;
  const Frame = library ? MaterialLibraryScreen : View;
  const contents = (
    <Frame
      style={library ? undefined : styles.panel}
      testID="generated-report-browser"
    >
      <AppText
        accessibilityRole="header"
        style={library ? styles.libraryHeading : styles.heading}
      >
        {destination ? t('records.generatedConversationMaterials') : copy.title}
      </AppText>
      {children}
    </Frame>
  );
  return onProtectionLost ? (
    <AppointmentPreparationSnapshotSurface
      onLocalized={generation => {
        onProtectionLost();
        setCoverage(generation);
      }}
      presentationGeneration={coverage}
    >
      {contents}
    </AppointmentPreparationSnapshotSurface>
  ) : (
    contents
  );
}

export function GeneratedReportDescription({
  destination,
}: {
  readonly destination: boolean;
}) {
  return (
    <AppText style={destination ? styles.libraryDescription : undefined}>
      {copy.description}
    </AppText>
  );
}

/** Status copy stays separate from row identity and the catalog mutation owner. */
export function GeneratedReportStatus({
  state,
  retry,
}: {
  readonly state: 'idle' | 'loading' | 'ready' | 'failed' | 'unavailable';
  readonly retry: () => void;
}) {
  if (state === 'loading')
    return <AppText accessibilityLiveRegion="polite">{copy.loading}</AppText>;
  if (state === 'unavailable')
    return <AppText accessibilityRole="alert">{copy.unavailable}</AppText>;
  if (state !== 'failed') return null;
  return (
    <>
      <AppText accessibilityRole="alert">{copy.failed}</AppText>
      <AppButton title={copy.retry} onPress={retry} />
    </>
  );
}
