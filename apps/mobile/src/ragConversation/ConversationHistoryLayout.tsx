import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type ComponentRef,
} from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import { resolveAdaptiveColumns } from '../layout/adaptiveColumnsPlan';
import {
  adaptiveColumnPanelStyle,
  adaptiveColumnsGeometry,
  retainMeasuredBounds,
} from '../layout/adaptiveColumnsPresentation';
import { rowGap, styles } from './ConversationHistoryLayout.styles';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import {
  useNavigationContentInset,
  useNavigationOcclusion,
} from '../navigation/useNavigationContentInset';
import { ConversationHistoryListPane } from './ConversationHistoryListPane';
import { ConversationHistoryPreview } from './ConversationHistoryPreview';
import type { ConversationSession } from './conversationSessions';
import type {
  ConversationHistoryRow,
  HistoryDeletionActions,
} from './ConversationHistoryScreen';
import { useHistoryPageEdgeScroll } from './useConversationOwnedEdgeScroll';
/** Measures this screen's usable parent so Duo panels honor the actual native regions. */
export function ConversationHistoryLayout({
  deletion,
  feedback,
  onBack,
  onOpenSelectedSession,
  onCreateSession,
  onDeleteSession,
  onOpenSavedAnalysis,
  onOpenSavedVisitQuestions,
  onSelectSession,
  onEndReached,
  rows,
  conversationCount,
  returnOnCreate = false,
  selectedSession,
}: {
  readonly deletion: HistoryDeletionActions | null;
  readonly feedback?: ReactNode;
  readonly onBack: () => void;
  readonly onOpenSelectedSession?: () => void;
  readonly onCreateSession: () => false | void;
  readonly onDeleteSession: (id: number) => void;
  readonly onOpenSavedAnalysis?: () => void;
  readonly onOpenSavedVisitQuestions?: () => void;
  readonly onSelectSession: (id: number) => false | void;
  /** Reached near the end of the listed rows; History reads its next page. */
  readonly onEndReached?: () => void;
  readonly rows: readonly ConversationHistoryRow[];
  /** Listed rows plus saved conversations on pages not read yet. */
  readonly conversationCount?: number;
  readonly returnOnCreate?: boolean;
  readonly selectedSession: ConversationSession | null;
}) {
  const { fontScale, width } = useWindowDimensions();
  const occlusion = useNavigationOcclusion();
  const geometry = useNavigationGeometry();
  const inset = useNavigationContentInset();
  const edge = useHistoryPageEdgeScroll();
  const hostRef = useRef<HostInstance | null>(null);
  const pageRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const pageOffset = useRef(0);
  const pageExtent = useRef({ viewport: 0, content: 0 });
  const reachEnd = () => {
    const { viewport, content } = pageExtent.current;
    // Read ahead by one screen so rows already shown never move.
    if (
      viewport > 0 &&
      content > 0 &&
      pageOffset.current + viewport * 2 >= content
    )
      onEndReached?.();
  };
  const savedWideOffset = useRef(0);
  const restoreWideOffset = useRef(false);
  const [measuredBounds, setMeasuredBounds] = useState<{
    readonly x: number;
    readonly width: number;
  } | null>(null);
  const measureHost = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    // The native sensor reports window coordinates, so measure this same route-owned host.
    host.measureInWindow((x, _y, nextWidth) => {
      if (!Number.isFinite(x) || !Number.isFinite(nextWidth) || nextWidth <= 0)
        return;
      setMeasuredBounds(previous =>
        retainMeasuredBounds(previous, x, nextWidth),
      );
    });
  }, []);
  const { plan, singlePlan } = useMemo(() => {
    const input = {
      ...adaptiveColumnsGeometry(
        width,
        fontScale,
        occlusion,
        geometry,
        measuredBounds,
      ),
      hasNativeOcclusion: geometry?.reservedRegions.some(
        region => region.isActive && region.kind === 'occlusion',
      ),
    };
    // Keep wide-preview eligibility, but place both sections in one usable region.
    return {
      plan: resolveAdaptiveColumns({ ...input, hasSecondary: true }),
      singlePlan: resolveAdaptiveColumns({ ...input, hasSecondary: false }),
    };
  }, [fontScale, geometry, measuredBounds, occlusion, width]);
  const previousColumns = useRef(plan.columns);
  useLayoutEffect(() => {
    const previous = previousColumns.current;
    previousColumns.current = plan.columns;
    if (previous === 2 && plan.columns === 1)
      savedWideOffset.current = pageOffset.current;
    if (previous === 1 && plan.columns === 2) restoreWideOffset.current = true;
  }, [plan.columns]);

  useEffect(() => {
    measureHost();
  }, [
    fontScale,
    geometry,
    measureHost,
    occlusion.systemInsets.left,
    occlusion.systemInsets.right,
    occlusion.viewportInsets.left,
    occlusion.viewportInsets.right,
    width,
  ]);

  const layoutStyle = useMemo<ViewStyle>(
    () => ({
      flexGrow: 1,
      minWidth: 0,
      minHeight: 0,
      flexDirection: 'column',
      width: Math.max(0, singlePlan.contentWidth - singlePlan.leadingInset),
      marginStart: singlePlan.leadingInset,
      columnGap: 0,
      rowGap,
    }),
    [singlePlan],
  );
  const panelStyle = useMemo(
    () => adaptiveColumnPanelStyle(plan.columns, singlePlan.primaryWidth),
    [plan.columns, singlePlan.primaryWidth],
  );
  const create = () => {
    if (onCreateSession() === false) return;
    if (returnOnCreate || plan.columns === 1) onBack();
  };
  const select = (id: number) => {
    // Native row events can arrive after deletion; never open an unrelated session.
    if (!rows.some(row => row.id === id)) return;
    if (onSelectSession(id) === false) return;
    (onOpenSelectedSession ?? onBack)();
  };
  return (
    <View style={[styles.screen, inset]} {...edge.hostProps}>
      {/* A single page moves the header, native rows, and selected preview together. */}
      <ScrollView
        ref={pageRef}
        testID="conversation-history-page"
        {...edge.scrollProps}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={event => {
          pageOffset.current = event.nativeEvent.contentOffset.y;
          pageExtent.current = {
            viewport: event.nativeEvent.layoutMeasurement.height,
            content: event.nativeEvent.contentSize.height,
          };
          reachEnd();
        }}
        onLayout={event => {
          pageExtent.current = {
            ...pageExtent.current,
            viewport: event.nativeEvent.layout.height,
          };
          reachEnd();
        }}
        onContentSizeChange={(_width, height) => {
          pageExtent.current = { ...pageExtent.current, content: height };
          reachEnd();
          if (!restoreWideOffset.current) return;
          // Restore only after the wider preview has contributed its actual height.
          restoreWideOffset.current = false;
          pageRef.current?.scrollTo({
            y: savedWideOffset.current,
            animated: false,
          });
        }}
      >
        <View
          ref={hostRef}
          onLayout={measureHost}
          style={styles.measurementHost}
          testID="conversation-history-measurement-host"
        >
          <View
            style={[styles.layout, layoutStyle]}
            testID="conversation-history-layout"
          >
            <View
              style={[styles.panel, panelStyle]}
              testID="conversation-history-layout-primary"
            >
              <ConversationHistoryListPane
                deletion={deletion}
                feedback={feedback}
                onCreateSession={create}
                onDeleteSession={onDeleteSession}
                onOpenSavedAnalysis={onOpenSavedAnalysis}
                onOpenSavedVisitQuestions={onOpenSavedVisitQuestions}
                onSelectSession={select}
                rows={rows}
                conversationCount={conversationCount}
              />
            </View>
            {plan.columns === 2 ? (
              <View
                style={[styles.panel, panelStyle]}
                testID="conversation-history-layout-secondary"
              >
                <ConversationHistoryPreview session={selectedSession} />
              </View>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
