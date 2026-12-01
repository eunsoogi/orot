import { useState, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useConversationWorkspaceBounds } from './useConversationWorkspaceBounds';
import { ConversationOverviewVisibility } from './ConversationOverviewContent';
import { OverviewConversationSurface } from '../routes/overview/OverviewConversationSurface';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import ConversationRestoreIndicator from './ConversationRestoreIndicator';
import { DirectPhotoPresentationScope } from './DirectPhotoPresentationScope';
import {
  ConversationPhotoNativeMount,
  type PhotoMountedSession,
  useConversationPhotoForeground,
} from './ConversationPhotoNativeMount';
import { capturePhotoRouteGeneration } from './conversationPhotoRouteGeneration';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import type { ConversationWorkspace } from './ConversationWorkspace';
import { useConversationSessions } from './ConversationSessionsContext';

/** Change the workspace layout without changing the owning session or its photo authority. */
export function ConversationOverviewWorkspace({
  children,
  session,
  composer,
  isEntryCurrent,
  photoPresentationAllowed,
  photoOwnerKey,
  routeKey,
}: Omit<ComponentProps<typeof ConversationWorkspace>, 'isEntryCurrent'> & {
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean };
  overviewContent?: ReactNode;
}) {
  const { ref, measure, profileVisualLift } =
    useConversationWorkspaceBounds(routeKey);
  const store = useConversationSessions();
  const foreground = useConversationPhotoForeground();
  const [mount, setMount] = useState<PhotoMountedSession>();
  const durableSession = store.savedReportLease(session.id) ?? undefined;
  const ownsPresentation = () =>
    (photoPresentationAllowed?.() ?? true) && (isEntryCurrent?.() ?? true);
  const primaryRoute = Boolean(
    foreground && routeKey && isEntryCurrent?.() === true && ownsPresentation(),
  );
  const coldMount =
    primaryRoute &&
    mount !== undefined &&
    mount.id === durableSession?.id &&
    mount.version === durableSession.version &&
    mount.generation === capturePhotoRouteGeneration();
  return (
    <View
      ref={ref}
      onLayout={measure}
      style={styles.host}
      testID="conversation-workspace-host"
    >
      {primaryRoute ? (
        <ConversationPhotoNativeMount
          durableSession={durableSession}
          onDurableMount={setMount}
        />
      ) : null}
      <DirectPhotoPresentationScope
        sessionId={session.id}
        nativeColdRoute={coldMount}
        ownerKey={photoOwnerKey}
        routeCurrent={ownsPresentation}
        available={
          !conversationComposerDisabled(session) &&
          !session.leaseRefreshRequired
        }
      >
        <OverviewConversationSurface
          session={session}
          profileVisualLift={profileVisualLift}
          composer={composer}
          mayShowReply={ownsPresentation()}
        >
          <NavigationLeaveStateRegistrationProvider
            registerLeaveState={ignoreDashboardLeaveRegistration}
          >
            <ConversationOverviewVisibility.Provider
              // Keep the mounted dashboard listening for foreground transitions;
              // only interaction uses the stricter foreground action callback.
              value={
                (isEntryCurrent?.routeOwnsDraft ?? isEntryCurrent)?.() !== false
              }
            >
              <ConversationRestoreIndicator
                restoringHistory={session.restoring === true}
                restoreFailed={session.restoreFailed === true}
              />
              {children}
            </ConversationOverviewVisibility.Provider>
          </NavigationLeaveStateRegistrationProvider>
        </OverviewConversationSurface>
      </DirectPhotoPresentationScope>
    </View>
  );
}

// The shared Conversation screen owns leave state for the unified root.
const ignoreDashboardLeaveRegistration = () => () => {};

const styles = StyleSheet.create({ host: { flex: 1, minHeight: 0 } });
