import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useConversationWorkspaceBounds } from './useConversationWorkspaceBounds';
import { ConversationOverviewVisibility } from './ConversationOverviewContent';
import { OverviewConversationSurface } from '../routes/overview/OverviewConversationSurface';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import { DirectPhotoPresentationScope } from './DirectPhotoPresentationScope';
import { OverviewFirstUseComposer } from './OverviewFirstUseComposer';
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
  firstUse,
}: Omit<ComponentProps<typeof ConversationWorkspace>, 'isEntryCurrent'> & {
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean };
  overviewContent?: ReactNode;
  firstUse?: Pick<
    ComponentProps<typeof OverviewFirstUseComposer>,
    'store' | 'providerSelection'
  >;
  dismissOverviewPlainFinal?: (sessionId: number, messageId: number) => void;
}) {
  const { ref, measure, profileVisualLift } =
    useConversationWorkspaceBounds(routeKey);
  const ownsPresentation = () =>
    (photoPresentationAllowed?.() ?? true) && (isEntryCurrent?.() ?? true);
  return (
    <View
      ref={ref}
      onLayout={measure}
      style={styles.host}
      testID="conversation-workspace-host"
    >
      {/* The composer publishes previews here. History paints the owned transcript. */}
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
            if (ownsPresentation())
              dismissOverviewPlainFinal?.(session.id, messageId);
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
              {firstUse ? (
                <OverviewFirstUseComposer
                  {...firstUse}
                  session={session}
                  isCurrent={isEntryCurrent}
                >
                  {children}
                </OverviewFirstUseComposer>
              ) : (
                children
              )}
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
