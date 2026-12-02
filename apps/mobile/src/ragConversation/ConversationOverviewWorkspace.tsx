import type { ComponentProps, ReactNode } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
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
  dismissOverviewPlainFinal,
}: Omit<ComponentProps<typeof ConversationWorkspace>, 'isEntryCurrent'> & {
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean };
  overviewContent?: ReactNode;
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
          composerCompanion={
            <OverviewPendingPhoto
              session={session}
              sourceActions={sourceActions}
            />
          }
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
  const { fontScale } = useWindowDimensions();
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
  // In the accessibility-size dock, a full-width timestamp row can leave less than
  // one thumbnail's height. Keep the status beside the photo and caption viewport.
  const inlineReceipt = fontScale >= 2;
  return (
    <View
      style={[styles.pendingPhoto, inlineReceipt && styles.inlinePendingPhoto]}
      key={message.id}
      testID="overview-pending-photo-lane"
    >
      {/* The caption may scroll while the receipt remains independently visible. */}
      <ScrollView
        style={[
          styles.pendingPhotoBody,
          inlineReceipt && styles.inlinePendingPhotoBody,
        ]}
        keyboardShouldPersistTaps="handled"
        testID="overview-pending-photo-body"
      >
        <CompactConversationPhotoPreview.Provider value={true}>
          <ConversationMessage message={message} {...sourceActions} />
        </CompactConversationPhotoPreview.Provider>
      </ScrollView>
      <ConversationMessageReceipt
        delivery={message.delivery}
        pending
        inlinePending={inlineReceipt}
      />
    </View>
  );
}

// The shared Conversation screen owns leave state for the unified root.
const ignoreDashboardLeaveRegistration = () => () => {};

const styles = StyleSheet.create({
  host: { flex: 1, minHeight: 0 },
  pendingPhoto: { flexShrink: 1, minHeight: 0 },
  inlinePendingPhoto: { flexDirection: 'row', gap: 8 },
  pendingPhotoBody: { flexGrow: 0, flexShrink: 1, maxHeight: 200 },
  inlinePendingPhotoBody: { flexGrow: 1, minWidth: 0, minHeight: 0 },
});
