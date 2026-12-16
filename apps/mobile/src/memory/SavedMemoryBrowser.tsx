import { savedMemoryDatabaseOwner } from './savedMemoryReturn';
import { supportsPhysicalSavedMemoryDeletion } from './savedMemoryRemovalCommand';
import { useNavigationRouteScrollPosition } from '../navigation/NavigationRouteScrollView';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useAppForegroundTransitions } from '../appEntry/appForeground';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { t } from '../i18n';
import { SavedMemorySwipeRow } from './SavedMemorySwipeRow';
import { useSavedMemorySwipeActions } from './useSavedMemorySwipeActions';
import {
  savedMemoryPageSize,
  useSavedMemoryShareRows,
} from './useSavedMemoryShareRows';
import { useSavedMemories, type SavedMemory } from './useSavedMemories';
import {
  MaterialLibraryRows,
  MaterialLibraryScreen,
  useMaterialLibraryTitleInset,
  materialLibraryStyles as styles,
} from '../layout/MaterialLibraryRows';
/** Summaries remain local; navigation receives only the selected memory ID, never text. */
export function SavedMemoryBrowser({
  load,
  active = true,
  ownership,
  onOpenMemory,
}: {
  readonly active?: boolean;
  readonly load?: () => Promise<SavedMemory[]>;
  readonly ownership?: NavigationRouteOwnership;
  readonly onOpenMemory?: (id: string, owner?: () => boolean) => void;
}) {
  const titleInset = useMaterialLibraryTitleInset();
  const { rows, state, refresh, refreshReadOnly, blocked, readyRead } =
    useSavedMemories(load, active, ownership, 'list');
  const [visible, setVisible] = useState(savedMemoryPageSize);
  const position = useNavigationRouteScrollPosition();
  const viewport = useRef({ active, ownership, read: readyRead });
  useLayoutEffect(() => {
    // A new loader can retire the displayed read before its passive cleanup.
    viewport.current = { active, ownership, read: readyRead };
  }, [active, ownership, readyRead]);
  const pendingViewport = useRef<{
    read: NonNullable<typeof readyRead>;
    restore: ReturnType<NonNullable<typeof position>['capture']>;
    frame?: symbol;
  }>(null);
  const [revealed, setRevealed] = useState<string>();
  const shares = useSavedMemoryShareRows(
    ownership && onOpenMemory ? readyRead : null,
    visible,
  );
  const { busy, error, requestDelete, requestShare, retireShare } =
    useSavedMemorySwipeActions({
      read: readyRead,
      owner: ownership,
      refresh: refreshReadOnly,
      blocked,
    });
  useEffect(() => setRevealed(undefined), [readyRead]);
  // An admitted row owns its checkpoint, not the component or a future
  // route. Check native focus and the current read again inside the frame:
  // Back can be followed by a new detail, a deleted source, or a device lock.
  const restoreViewport = useCallback(() => {
    const saved = pendingViewport.current;
    if (!saved) return;
    const ownsViewport = () =>
      saved.read === viewport.current.read &&
      saved.read.ownership === viewport.current.ownership &&
      saved.read.canDisplay();
    if (!ownsViewport()) {
      pendingViewport.current = null;
      return;
    }
    const canScroll = () => viewport.current.active && saved.read.isCurrent();
    if (saved.frame || !canScroll()) return;
    const frame = Symbol();
    saved.frame = frame;
    saved.restore(() => {
      if (pendingViewport.current !== saved || saved.frame !== frame)
        return false;
      saved.frame = undefined;
      if (!ownsViewport()) {
        pendingViewport.current = null;
        return false;
      }
      if (!canScroll()) return false;
      pendingViewport.current = null;
      return true;
    });
  }, []);
  useEffect(() => {
    restoreViewport();
    return ownership?.subscribe(restoreViewport);
  }, [active, ownership, restoreViewport, state]);
  useAppForegroundTransitions(restoreViewport, () => {
    // Retire the operation and queued scroll, never the displayed rows.
    retireShare();
    if (pendingViewport.current) pendingViewport.current.frame = undefined;
  });
  // Retain the page bound while a native detail owns focus, so Back restores the same list position.
  return (
    <MaterialLibraryScreen testID="saved-memory-browser">
      <PageHeading style={titleInset} testID="saved-memory-title">
        {t('savedMemory.title')}
      </PageHeading>
      <Text style={styles.description}>{t('savedMemory.privacy')}</Text>
      {state === 'loading' && (
        <Text accessibilityLiveRegion="polite">{t('savedMemory.loading')}</Text>
      )}
      {state === 'invalidated' && (
        <>
          <Text accessibilityLiveRegion="polite">
            {t('savedMemory.invalidated')}
          </Text>
          <AppButton
            title={t('savedMemory.reload')}
            onPress={() => {
              refresh();
            }}
          />
        </>
      )}
      {state === 'failed' && (
        <>
          <Text accessibilityRole="alert">{t('savedMemory.failed')}</Text>
          <AppButton
            variant="neutral"
            title={t('savedMemory.retry')}
            onPress={() => {
              refresh();
            }}
          />
        </>
      )}
      {error && state === 'ready' ? (
        <Text accessibilityRole="alert">{error}</Text>
      ) : null}
      {state === 'ready' && (
        <>
          <Text accessibilityLiveRegion="polite">
            {rows.length
              ? t('savedMemory.count', { count: rows.length })
              : t('savedMemory.empty')}
          </Text>
          {rows.length ? (
            <MaterialLibraryRows rowOwnedPaint testID="saved-memory-rows">
              {rows.slice(0, visible).map((row, index) => (
                <SavedMemorySwipeRow
                  key={row.id}
                  row={row}
                  enabled={Boolean(ownership && readyRead)}
                  disabled={busy || blocked}
                  revealed={revealed === row.id}
                  onReveal={open =>
                    setRevealed(current =>
                      open ? row.id : current === row.id ? undefined : current,
                    )
                  }
                  divider={index + 1 < Math.min(visible, rows.length)}
                  share={shares?.get(row)}
                  onShare={target => {
                    setRevealed(undefined);
                    requestShare(target);
                  }}
                  onDelete={() => {
                    setRevealed(undefined);
                    requestDelete(row);
                  }}
                  onAccessibleDelete={
                    onOpenMemory && supportsPhysicalSavedMemoryDeletion(row)
                      ? () => requestDelete(row, true)
                      : undefined
                  }
                  onOpen={
                    onOpenMemory &&
                    (() => {
                      if (!readyRead?.isCurrent()) return;
                      retireShare();
                      setRevealed(undefined);
                      if (position)
                        pendingViewport.current = {
                          read: readyRead,
                          restore: position.capture(true),
                        };
                      const owner = savedMemoryDatabaseOwner(readyRead.rows);
                      if (owner) onOpenMemory(row.id, owner);
                      else onOpenMemory(row.id);
                    })
                  }
                />
              ))}
            </MaterialLibraryRows>
          ) : null}
          {visible < rows.length && (
            <AppButton
              variant="neutral"
              title={t('savedMemory.more')}
              onPress={() => setVisible(value => value + savedMemoryPageSize)}
            />
          )}
        </>
      )}
    </MaterialLibraryScreen>
  );
}
