import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useConversationWorkspaceBounds } from './useConversationWorkspaceBounds';
import { ConversationOverviewVisibility } from './ConversationOverviewContent';
import { OverviewConversationSurface } from '../routes/overview/OverviewConversationSurface';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import { DirectPhotoPresentationScope } from './DirectPhotoPresentationScope';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import type { ConversationWorkspace } from './ConversationWorkspace';

/** Change the workspace layout without changing the owning session or its photo authority. */
export function ConversationOverviewWorkspace({
  children,
  session,
  composer,
  isEntryCurrent,
  photoPresentationAllowed,
  photoOwnerKey,
  routeKey,
  dismissOverviewPlainFinal,
  dismissError,
}: Omit<ComponentProps<typeof ConversationWorkspace>, 'isEntryCurrent'> & {
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean };
  overviewContent?: ReactNode;
  dismissOverviewPlainFinal?: (sessionId: number, messageId: number) => void;
  dismissError?: (sessionId: number) => void;
}) {
  const { ref, measure, profileVisualLift } =
    useConversationWorkspaceBounds(routeKey);
  const ownsPresentation = () =>
    (photoPresentationAllowed?.() ?? true) &&
    ((isEntryCurrent?.routeOwnsDraft ?? isEntryCurrent)?.() ?? true);
  return (
    <View
      ref={ref}
      onLayout={measure}
      style={styles.host}
      testID="conversation-workspace-host"
    >
      {/* The composer and pending photo share the same route-owned preview scope. */}
      <DirectPhotoPresentationScope
        sessionId={session.id}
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
          onDismissFinal={messageId => {
            if (ownsPresentation() && isEntryCurrent?.() !== false)
              dismissOverviewPlainFinal?.(session.id, messageId);
          }}
          onDismissError={() => {
            if (ownsPresentation() && isEntryCurrent?.() !== false)
              dismissError?.(session.id);
          }}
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
              {/* Saved transcript recovery is rendered only by History. */}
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

const styles = StyleSheet.create({
  host: { flex: 1, minHeight: 0 },
});
