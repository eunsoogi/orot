import type { ComponentProps, ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useConversationWorkspaceBounds } from './useConversationWorkspaceBounds';
import { ConversationOverviewVisibility } from './ConversationOverviewContent';
import { OverviewConversationSurface } from '../routes/overview/OverviewConversationSurface';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import {
  DirectPhotoPresentationScope,
  useDirectPhotoPresentation,
} from './DirectPhotoPresentationScope';
import { presentDirectPhotos } from './directPhotoPresentation';
import { sentPhotoPreview } from './conversationBubblePaint';
import { ConversationMessage } from './ConversationMessage';
import { ConversationMessageReceipt } from './ConversationMessageReceipt';
import { CompactConversationPhotoPreview } from './ConversationSentPhoto';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import type { ConversationWorkspace } from './ConversationWorkspace';

/** Change the workspace layout without changing the owning session or its photo authority. */
export function ConversationOverviewWorkspace({
  children,
  session,
  sourceActions,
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
          composer={
            <>
              {composer}
              <OverviewPendingPhoto
                session={session}
                sourceActions={sourceActions}
              />
            </>
          }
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
              {/* Saved transcript recovery is rendered only by History. */}
              {children}
            </ConversationOverviewVisibility.Provider>
          </NavigationLeaveStateRegistrationProvider>
        </OverviewConversationSurface>
      </DirectPhotoPresentationScope>
    </View>
  );
}

/** Decorate the existing pending turn with pixels from this route's live photo owner. */
function OverviewPendingPhoto({
  session,
  sourceActions,
}: Pick<
  ComponentProps<typeof ConversationWorkspace>,
  'session' | 'sourceActions'
>) {
  const photos = useDirectPhotoPresentation();
  if (!photos.length) return null;
  const pending = session.currentDisplayMessages?.find(
    message =>
      message.role === 'user' &&
      message.deliveryPending &&
      message.photoAttached,
  );
  if (!pending) return null;
  const [message] = presentDirectPhotos([pending], photos, session.id);
  if (!message || !sentPhotoPreview(message)) return null;
  return (
    // Anchor only this pending bubble to the dock so the reading scroll stays in place.
    <ScrollView
      style={styles.pendingPhoto}
      key={message.id}
      keyboardShouldPersistTaps="handled"
    >
      <CompactConversationPhotoPreview.Provider value={true}>
        <ConversationMessage message={message} {...sourceActions} />
      </CompactConversationPhotoPreview.Provider>
      <ConversationMessageReceipt delivery={message.delivery} pending />
    </ScrollView>
  );
}

// The shared Conversation screen owns leave state for the unified root.
const ignoreDashboardLeaveRegistration = () => () => {};

const styles = StyleSheet.create({
  host: { flex: 1, minHeight: 0 },
  pendingPhoto: {
    position: 'absolute',
    bottom: '100%',
    right: pageHeadingHorizontalInset,
    maxWidth: '85%',
    maxHeight: 200,
  },
});
