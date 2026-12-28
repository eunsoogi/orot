import { formatDateTime, t } from '../i18n';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { AppButton } from '../layout/AppButton';
import {
  MaterialLibraryRow,
  MaterialLibraryRows,
  MaterialLibraryScreen,
  useMaterialLibraryTitleInset,
} from '../layout/MaterialLibraryRows';
import { generatedReportCopy as copy, unavailableReportCopy } from './text';
import type { GeneratedReportRow } from './types';
import { GeneratedReportCatalogRemoval } from './GeneratedReportCatalogRemoval';
import type { CatalogShare } from './catalogBrowserActions';
import { catalogPresentationKey } from './recentConversationTapRevision';
import { generatedReportBrowserStyles as styles } from './generatedReportBrowserStyles';

export type GeneratedReportPagination =
  'idle' | 'ready' | 'loading' | 'failed' | 'complete';

/** The list publishes metadata only; opening a row is the protected content read. */
export function GeneratedReportRows({
  rows,
  active = true,
  blocked = false,
  pagination,
  onOpen,
  onMore,
  onRemove,
  onShare,
}: {
  readonly rows: readonly GeneratedReportRow[];
  readonly active?: boolean;
  readonly blocked?: boolean;
  readonly pagination: GeneratedReportPagination;
  readonly onOpen: (row: GeneratedReportRow) => void;
  readonly onRemove?: (row: GeneratedReportRow) => void;
  readonly onShare?: CatalogShare;
  readonly onMore: () => void;
}) {
  const [openRow, setOpenRow] = useState<GeneratedReportRow>();
  const sharing = useRef<(() => void) | undefined>(undefined);
  const cancelShare = () => {
    sharing.current?.();
    sharing.current = undefined;
  };
  const shareAvailable = Boolean(onShare);
  useLayoutEffect(() => cancelShare, [rows, blocked, active, shareAvailable]);
  const share: CatalogShare | undefined = onShare
    ? (row, anchor) => {
        const retire = onShare(row, anchor);
        if (retire) sharing.current = retire;
        return retire;
      }
    : undefined;
  return (
    <>
      {rows.length === 0 ? (
        <AppText>{copy.empty}</AppText>
      ) : (
        <MaterialLibraryRows rowOwnedPaint testID="generated-report-rows">
          {rows.map((row, index) => (
            <GeneratedReportCatalogRemoval
              key={catalogPresentationKey(row)}
              row={row}
              divider={index + 1 < rows.length}
              remove={
                onRemove &&
                (item => {
                  cancelShare();
                  onRemove(item);
                })
              }
              share={share}
              disabled={blocked}
              revealed={openRow === row}
              onReveal={open => {
                if (open) cancelShare();
                setOpenRow(current =>
                  open ? row : current === row ? undefined : current,
                );
              }}
            >
              {(insideSwipeFace, requestRemove, requestShare) => (
                <MaterialLibraryRow
                  insideSwipeFace={insideSwipeFace}
                  disabled={blocked}
                  testID={`generated-report-${row.key}`}
                  divider={index + 1 < rows.length}
                  accessibilityActions={
                    requestRemove
                      ? [
                          ...(requestShare
                            ? [
                                {
                                  name: 'share-catalog-material',
                                  label: copy.catalogShare,
                                },
                              ]
                            : []),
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
                            'share-catalog-material'
                          )
                            requestShare?.();
                          if (
                            event.nativeEvent.actionName ===
                            'remove-catalog-material'
                          )
                            requestRemove();
                        }
                      : undefined
                  }
                  title={copy[row.kind]}
                  summary={`${formatDateTime(new Date(row.createdAt))}${row.unavailable ? ' ' + unavailableReportCopy(row.kind) : ''}`}
                  onPress={() => {
                    cancelShare();
                    setOpenRow(undefined);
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
}: {
  readonly selected: boolean;
  readonly destination: boolean;
  readonly children: ReactNode;
}) {
  const library = destination && !selected;
  const Frame = library ? MaterialLibraryScreen : View;
  const contents = (
    <Frame
      style={library ? undefined : styles.panel}
      testID="generated-report-browser"
    >
      {library ? (
        <GeneratedReportLibraryHeading />
      ) : (
        <AppText accessibilityRole="header" style={styles.heading}>
          {destination
            ? t('records.generatedConversationMaterials')
            : copy.title}
        </AppText>
      )}
      {children}
    </Frame>
  );
  return contents;
}

/** Shared title for the saved browser and its metadata-only attachment view. */
export function GeneratedReportLibraryHeading() {
  const titleInset = useMaterialLibraryTitleInset();
  return (
    <PageHeading style={titleInset} testID="generated-reports-title">
      {t('records.generatedConversationMaterials')}
    </PageHeading>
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
  kind,
}: {
  readonly state: 'idle' | 'loading' | 'ready' | 'failed' | 'unavailable';
  readonly retry: () => void;
  readonly kind?: GeneratedReportRow['kind'];
}) {
  if (state === 'loading')
    return <AppText accessibilityLiveRegion="polite">{copy.loading}</AppText>;
  if (state === 'unavailable')
    return (
      <AppText accessibilityRole="alert">{unavailableReportCopy(kind)}</AppText>
    );
  if (state !== 'failed') return null;
  return (
    <>
      <AppText accessibilityRole="alert">{copy.failed}</AppText>
      <AppButton title={copy.retry} onPress={retry} />
    </>
  );
}
