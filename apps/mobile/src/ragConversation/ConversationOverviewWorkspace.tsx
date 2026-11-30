import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { useConversationWorkspaceBounds } from './useConversationWorkspaceBounds';
import { ConversationOverviewVisibility } from './ConversationOverviewContent';
import { OverviewConversationSurface } from '../routes/overview/OverviewConversationSurface';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import ConversationRestoreIndicator from './ConversationRestoreIndicator';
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
}: Omit<ComponentProps<typeof ConversationWorkspace>, 'isEntryCurrent'> & {
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean };
  overviewContent?: ReactNode;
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
              {ownsPresentation() &&
              session.errorSurface !== 'composerPreflight' &&
              session.error ? (
                <AppText
                  accessibilityRole="alert"
                  testID="rag-conversation-error"
                >
                  {session.error}
                </AppText>
              ) : null}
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

/** Reuse the selected-provider control in the dashboard's single scroll content. */
export function overviewWithProvider(body: ReactNode, provider: ReactNode) {
  return !body ? undefined : (
    <>
      {provider}
      {body}
    </>
  );
}
