import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { AccessibilityInfo, findNodeHandle, View } from 'react-native';
import { formatDateTime } from '../i18n';
import { conversationDeletionCopy as copy } from '../i18n/conversationDeletionKo';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { savedResearchBrowserStyles as styles } from './savedResearchBrowserStyles';
import { confirmResearchArtifactDeletion } from '../ragConversation/conversationDeletionActions';
import type {
  PreparedResearchDeletion,
  SavedResearchCatalogRow,
  SavedResearchDetail,
} from '../storage/researchArtifactCatalog';

export type SavedResearchBrowserPort = Readonly<{
  list: () => Promise<readonly SavedResearchCatalogRow[]>;
  readDetail: (id: number) => Promise<SavedResearchDetail | null>;
  prepareDelete: (
    id: number,
    revision: string,
  ) => Promise<PreparedResearchDeletion>;
}>;

/**
 * Records destination for "저장한 조사 결과".
 * Preserves already-displayed rows if a subsequent reload fails, refreshes
 * detail revisions on scope changes, and restores accessibility focus on close.
 */
export function SavedResearchBrowser({
  port,
  active = true,
}: {
  readonly port: SavedResearchBrowserPort;
  readonly active?: boolean;
}) {
  const [rows, setRows] = useState<readonly SavedResearchCatalogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<SavedResearchDetail | null>(null);
  const hasLoadedRef = useRef(false);
  const listHeadingRef = useRef<ComponentRef<typeof View>>(null);
  const pendingFocusRestoreRef = useRef(false);

  const restoreListFocus = useCallback(() => {
    const node = listHeadingRef.current
      ? findNodeHandle(listHeadingRef.current)
      : null;
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }, []);

  // Restore focus after the list heading remounts when leaving the detail view.
  useEffect(() => {
    if (!selected && pendingFocusRestoreRef.current) {
      pendingFocusRestoreRef.current = false;
      restoreListFocus();
    }
  }, [selected, restoreListFocus]);

  const load = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const next = await port.list();
      hasLoadedRef.current = true;
      setRows(next);
      setFailed(false);
    } catch {
      // Keep previously displayed rows intact on reload failures.
      if (!hasLoadedRef.current) setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [port]);

  useEffect(() => {
    if (active) load();
  }, [active, load]);

  const openDetail = useCallback(
    async (row: SavedResearchCatalogRow) => {
      try {
        const detail = await port.readDetail(row.id);
        setSelected(
          detail ?? { row: { ...row, unavailable: true }, artifact: null },
        );
      } catch {
        setSelected({ row: { ...row, unavailable: true }, artifact: null });
      }
    },
    [port],
  );

  const refreshAfterScopeChange = useCallback(
    (targetId: number) => {
      load();
      setSelected(prev => {
        if (prev?.row.id !== targetId) return prev;
        port
          .readDetail(targetId)
          .then(fresh => {
            setSelected(current => {
              if (current?.row.id !== targetId) return current;
              if (!fresh) pendingFocusRestoreRef.current = true;
              return fresh;
            });
          })
          .catch(() => {});
        return prev;
      });
    },
    [load, port],
  );

  const removeRow = useCallback(
    (row: SavedResearchCatalogRow, fromDetail: boolean) => {
      confirmResearchArtifactDeletion(
        () => port.prepareDelete(row.id, row.revision),
        () => {
          setRows(prev => prev.filter(item => item.id !== row.id));
          if (fromDetail) {
            pendingFocusRestoreRef.current = true;
            setSelected(prev => (prev?.row.id === row.id ? null : prev));
          } else {
            restoreListFocus();
          }
        },
        () => refreshAfterScopeChange(row.id),
      );
    },
    [port, refreshAfterScopeChange, restoreListFocus],
  );

  if (selected) {
    const { row, artifact } = selected;
    return (
      <View style={styles.container} testID="saved-research-detail">
        <AppButton
          testID="saved-research-back"
          title={copy.close}
          variant="neutral"
          onPress={() => {
            pendingFocusRestoreRef.current = true;
            setSelected(null);
          }}
        />
        <PageHeading>{copy.researchSectionTitle()}</PageHeading>
        {row.createdAt ? (
          <AppText style={styles.meta}>
            {formatDateTime(new Date(row.createdAt))}
          </AppText>
        ) : null}
        {row.unavailable || !artifact ? (
          <AppText testID="saved-research-unavailable" style={styles.meta}>
            {copy.unavailableMaterial}
          </AppText>
        ) : (
          <View style={styles.detailBody}>
            {row.title ? (
              <AppText style={styles.title}>{row.title}</AppText>
            ) : null}
            {artifact.generatedText ? (
              <AppText>{artifact.generatedText}</AppText>
            ) : null}
          </View>
        )}
        <AppButton
          testID={`saved-research-detail-delete-${row.id}`}
          title={copy.researchAction}
          accessibilityLabel={copy.researchAction}
          variant="destructive"
          onPress={() => removeRow(row, true)}
        />
      </View>
    );
  }

  return (
    <View style={styles.container} testID="saved-research-browser">
      <View ref={listHeadingRef} accessible collapsable={false}>
        <PageHeading testID="saved-research-title">
          {copy.researchSectionTitle()}
        </PageHeading>
      </View>
      {failed ? (
        <AppText testID="saved-research-load-error" style={styles.meta}>
          {copy.researchLoadFailed}
        </AppText>
      ) : !loading && rows.length === 0 ? (
        <AppText testID="saved-research-empty" style={styles.meta}>
          {copy.researchEmpty}
        </AppText>
      ) : (
        rows.map(row => (
          <View
            key={row.id}
            style={styles.card}
            testID={`saved-research-row-${row.id}`}
          >
            <AppText style={styles.title}>
              {row.unavailable
                ? copy.unavailableMaterial
                : (row.title ?? copy.researchSectionTitle())}
            </AppText>
            {row.createdAt ? (
              <AppText style={styles.meta}>
                {formatDateTime(new Date(row.createdAt))}
              </AppText>
            ) : null}
            <View style={styles.rowActions}>
              <AppButton
                testID={`saved-research-open-${row.id}`}
                title={copy.researchOpen}
                variant="neutral"
                onPress={() => openDetail(row)}
              />
              <AppButton
                testID={`saved-research-delete-${row.id}`}
                title={copy.researchAction}
                accessibilityLabel={copy.researchAction}
                variant="destructive"
                onPress={() => removeRow(row, false)}
              />
            </View>
          </View>
        ))
      )}
    </View>
  );
}
