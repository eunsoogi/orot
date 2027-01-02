import { ConversationLocalFileSources } from '../../ragConversation/ConversationLocalFileSources';
import { useContext, useState, type ReactNode } from 'react';
import {
  OverviewAnalysisProgress,
  type AnalysisProgress,
} from './useOverviewWidgetActionProgress';
import {
  OverviewActiveVisitContext,
  OverviewInlineErrorContext,
  type InlineErrorOwner,
  type OverviewActiveVisit,
} from './overviewInlineErrorOwnership';
import { t } from '../../i18n';
import { pendingOverviewDirectPhoto } from '../../ragConversation/overviewLiveConversationTurn';
import { AppText } from '../../layout/AppText';
import { OverviewPendingPhoto } from './OverviewPendingPhoto';
import { useAssistantAppearance } from '../../assistantAppearance/AssistantAppearanceProvider';
import { useWindowDimensions } from 'react-native';
import {
  OverviewFloatingProfileReply,
  overviewReplyChrome,
} from './OverviewFloatingProfileReply';
import { overviewProfileReply } from './overviewProfileReply';
import { FloatingAssistantSurface } from '../../assistantAppearance/FloatingAssistantSurface';
import { OverviewConversationScroll } from './OverviewConversationScroll';
import { useNavigationContentFrame } from '../../navigation/navigationContentFrame';
import { useNavigationGeometry } from '../../navigation/NavigationGeometryProvider';
import { residualDockedKeyboardHeight } from '../../navigation/navigationGeometry';
import { DockedKeyboardContext } from '../../navigation/useDockedKeyboardPadding';
import {
  NavigationOcclusionContext,
  useNavigationOcclusion,
} from '../../navigation/useNavigationContentInset';
import { FloatingComposerSurface } from '../../ragConversation/FloatingComposerSurface';
import {
  isOverviewKeyboardAtContentBottom,
  OverviewComposerCompactPlaceholder,
  OverviewComposerKeyboardGap,
  OverviewComposerOmitsFooter,
  overviewKeyboardVisualGap,
} from '../../ragConversation/ConversationOverviewContent';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

/** The dashboard and its analysis detail share one retained profile, composer
 * and scroll owner so changing reports cannot reset the active conversation. */
export function OverviewConversationSurface({
  session,
  composer,
  children,
  profileVisualLift,
  mayShowReply = false,
  onDismissFinal,
  onDismissError,
}: {
  readonly session: ConversationSession;
  readonly composer: ReactNode;
  readonly children: ReactNode;
  readonly profileVisualLift?: number;
  readonly mayShowReply?: boolean;
  readonly onDismissFinal?: (messageId: number) => void;
  readonly onDismissError?: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const routeFrame = useNavigationContentFrame();
  const geometry = useNavigationGeometry();
  const rootKeyboard = useContext(DockedKeyboardContext);
  const nativeKeyboardFrame = geometry?.dockedKeyboardFrame;
  // The stock Overview composer needs the native guide when its JS host hasn't resized.
  const keyboardClearance = composer
    ? residualDockedKeyboardHeight(
        routeFrame?.availableContentFrame,
        nativeKeyboardFrame,
      )
    : 0;
  const windowFrame = routeFrame?.windowFrame;
  // The root can resize before the guide arrives. Its local keyboard evidence
  // keeps the visual gap during that handoff without adding more clearance.
  const gapKeyboardFrame =
    nativeKeyboardFrame ??
    (rootKeyboard?.visible && windowFrame
      ? {
          ...windowFrame,
          y: windowFrame.y + windowFrame.height - rootKeyboard.height,
          height: rootKeyboard.height,
        }
      : undefined);
  const keyboardAtContentBottom =
    Boolean(composer) &&
    isOverviewKeyboardAtContentBottom(
      routeFrame?.availableContentFrame,
      gapKeyboardFrame,
    );
  const occlusion = useNavigationOcclusion();
  const homeEdge = occlusion.contentBottomSafeInset;
  // The side-rail composer must not also reserve the old home edge once the
  // local dock fallback has already moved it above that physical region.
  const composerOcclusion =
    keyboardClearance > 0 &&
    occlusion.placement === 'right' &&
    homeEdge !== undefined
      ? {
          ...occlusion,
          contentBottomSafeInset: Math.max(0, homeEdge - keyboardClearance),
        }
      : occlusion;
  const [dockHeight, setDockHeight] = useState<number | null>(null);
  const [replyViewport, setReplyViewport] = useState<number | null>(null);
  const [measured, setMeasured] = useState<{
    replyKey: string;
    height: number;
  } | null>(null);
  // At accessibility sizes the dock and dashboard need separate hit-tested bands.
  const docked = fontScale >= 2;
  // The preview scope tracks foreground visibility even when the session is unchanged.
  const pendingPhoto = pendingOverviewDirectPhoto(session);
  const directPhotoActivity = mayShowReply && pendingPhoto !== undefined;
  const compactPendingComposer = docked && directPhotoActivity;
  // Preserve the docked composer and its spoken profile status during photo work.
  const showProfileStatusText = !compactPendingComposer;
  const [analysis, setAnalysis] = useState<AnalysisProgress>();
  const [inlineErrorOwner, setInlineErrorOwner] = useState<InlineErrorOwner>();
  const [activeVisit, setActiveVisit] = useState<OverviewActiveVisit>();
  const reply = overviewProfileReply(
    session,
    mayShowReply,
    analysis?.owner === session.id ? analysis.kind : undefined,
    inlineErrorOwner?.owner === session.id ? inlineErrorOwner.kind : undefined,
    activeVisit?.owner === session.id ? activeVisit : undefined,
  );
  const appearance = useAssistantAppearance();
  const bodyViewport =
    replyViewport == null
      ? undefined
      : Math.max(0, replyViewport - overviewReplyChrome);
  // A shorter lane cannot host a usable scrolling control. Keep the full
  // message in the existing reading scroll until the viewport reopens.
  const inReadingFlow = bodyViewport !== undefined && bodyViewport < 44;
  const replyKey =
    reply?.type === 'final'
      ? `final:${session.id}:${reply.messageId}`
      : reply
        ? reply.type + ':' + reply.text
        : '';
  const dismiss =
    reply?.type === 'final' && onDismissFinal
      ? () => onDismissFinal(reply.messageId)
      : reply?.type === 'error' && onDismissError
        ? onDismissError
        : undefined;
  const overflowing =
    bodyViewport !== undefined &&
    measured?.replyKey === replyKey &&
    measured.height > bodyViewport + 1;
  const source = reply?.type === 'final' ? reply.fileSource : undefined;
  const fallbackAlert = reply?.type === 'error' && !appearance?.ready;
  const renderReply = (floating: boolean) =>
    reply && (
      <OverviewFloatingProfileReply
        key={replyKey}
        text={reply.text}
        error={reply.type === 'error'}
        floatingMaterial={floating}
        bodyViewport={floating ? bodyViewport : undefined}
        scrollable={floating && overflowing}
        onDismiss={dismiss}
        sources={source && <ConversationLocalFileSources source={source} />}
        onContentHeight={height =>
          setMeasured(current =>
            current?.replyKey === replyKey && current.height === height
              ? current
              : { replyKey, height },
          )
        }
      />
    );
  return (
    <FloatingAssistantSurface
      session={session}
      profileVisualLift={profileVisualLift}
      profileStatus={
        directPhotoActivity ? t('assistantAppearance.waiting') : undefined
      }
      showProfileStatusText={showProfileStatusText}
      bottomViewportClearance={keyboardClearance}
      reply={inReadingFlow ? null : renderReply(true)}
      replyBottomClearance={dockHeight}
      onReplyViewport={setReplyViewport}
      interactiveReply={overflowing || Boolean(dismiss || source)}
    >
      <FloatingComposerSurface
        docked={docked}
        onDockLayout={setDockHeight}
        composer={
          <OverviewComposerOmitsFooter.Provider value={true}>
            <OverviewComposerKeyboardGap.Provider
              value={keyboardAtContentBottom ? overviewKeyboardVisualGap : 0}
            >
              <NavigationOcclusionContext.Provider value={composerOcclusion}>
                <OverviewComposerCompactPlaceholder.Provider
                  value={compactPendingComposer}
                >
                  {composer}
                </OverviewComposerCompactPlaceholder.Provider>
              </NavigationOcclusionContext.Provider>
            </OverviewComposerKeyboardGap.Provider>
          </OverviewComposerOmitsFooter.Provider>
        }
      >
        <OverviewConversationScroll
          ownsBottom={Boolean(composer) && (docked || (dockHeight ?? 0) > 0)}
        >
          {fallbackAlert && reply ? (
            <AppText accessibilityRole="alert" testID="rag-conversation-error">
              {reply.text}
            </AppText>
          ) : null}
          {inReadingFlow && appearance?.ready ? renderReply(false) : null}
          {pendingPhoto ? (
            <OverviewPendingPhoto
              key={pendingPhoto.directPhotoTurnId}
              sessionId={session.id}
              message={pendingPhoto}
            />
          ) : null}
          <OverviewAnalysisProgress.Provider value={setAnalysis}>
            <OverviewInlineErrorContext.Provider value={setInlineErrorOwner}>
              <OverviewActiveVisitContext.Provider value={setActiveVisit}>
                {children}
              </OverviewActiveVisitContext.Provider>
            </OverviewInlineErrorContext.Provider>
          </OverviewAnalysisProgress.Provider>
        </OverviewConversationScroll>
      </FloatingComposerSurface>
    </FloatingAssistantSurface>
  );
}
