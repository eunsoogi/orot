import { AttachmentChooserEnabled } from './ConversationAttachmentChooser';
import { ReferencePickerEnabled } from './ConversationReferenceActions';
import { ConversationRecordingComposer } from './ConversationRecordingComposer';
import {
  useContext,
  useLayoutEffect,
  useMemo,
  useReducer,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { appSpacing } from '../layout/appSpacing';
import { appColors } from '../layout/appColors';
import { getRagConversationCopy } from './copy';
import { ConversationSteeringComposer } from './ConversationSteeringComposer';
import { OverviewComposerOmitsFooter } from './ConversationOverviewContent';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import { composerSendWithReportBookmark } from './composerReportBookmarkSend';
import type { ReportBookmarkVisibility } from './reportBookmarkOwnership';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';
import type { useConversationScreenControls } from './useConversationScreenControls';

type Controls = Pick<
  ReturnType<typeof useConversationScreenControls>,
  'photo' | 'status' | 'trailingAction'
>;

/** Input callbacks belong to one uninterrupted route/session activation.
 * The phase-free route predicate keeps an owned draft intact during backgrounding. */
function createDraftInputOwner(
  store: ConversationSessions,
  id: number,
  current?: ReportBookmarkVisibility,
) {
  let mounted = false;
  let didMount = false;
  let activation: object | undefined;
  const snapshot = () => {
    if (
      !store.ownsActiveSession(id) ||
      current?.route?.isCurrent() === false ||
      (current?.routeOwnsDraft ?? current)?.() === false
    ) {
      activation = undefined;
      return undefined;
    }
    return (activation ??= {});
  };
  const owns = (admitted: object | undefined) =>
    mounted && admitted !== undefined && admitted === snapshot();
  return {
    snapshot,
    owns,
    mount(refresh: () => void) {
      mounted = true;
      if (didMount) refresh();
      didMount = true;
      return () => {
        mounted = false;
        activation = undefined;
      };
    },
    subscribe(listener: () => void) {
      // Sample every ownership event, including a loss and regain between paints.
      const changed = () => {
        snapshot();
        listener();
      };
      const stopStore = store.subscribe(changed);
      const stopRoute = current?.route?.subscribe(changed);
      const stopRoot = current?.subscribeRoot?.(visible => {
        if (!visible) activation = undefined;
        listener();
      });
      return () => {
        stopStore();
        stopRoute?.();
        stopRoot?.();
      };
    },
    write(admitted: object | undefined, value: string) {
      if (owns(admitted)) store.setDraft(id, value);
    },
  };
}

/** Both placements share one authority for drafts, photos, steering, and feature-aware send. */
export function ConversationOwnedComposer({
  session,
  store,
  controls,
  referenceRouteKey,
  referenceRevision,
  isEntryCurrent,
  compact,
  maximumInputHeight,
  preflightError,
  onSend,
  prepareVisitQuestions,
  onOpenHistory,
  extraAction,
}: {
  readonly session: ConversationSession;
  readonly store: ConversationSessions;
  readonly referenceRouteKey?: string;
  readonly referenceRevision?: number;
  readonly controls: Controls;
  readonly isEntryCurrent?: ReportBookmarkVisibility;
  readonly compact: boolean;
  readonly maximumInputHeight?: number;
  readonly preflightError: string;
  readonly onSend: ConversationScreenProps['onSend'];
  readonly prepareVisitQuestions?: ConversationScreenProps['prepareVisitQuestions'];
  readonly onOpenHistory?: () => void;
  readonly extraAction?: ReactNode;
}) {
  const id = session.id;
  const draftInput = useMemo(
    () => createDraftInputOwner(store, id, isEntryCurrent),
    [store, id, isEntryCurrent],
  );
  const [, refreshDraftActivation] = useReducer(
    (value: number) => value + 1,
    0,
  );
  useLayoutEffect(() => draftInput.mount(refreshDraftActivation), [draftInput]);
  const draftActivation = useSyncExternalStore(
    draftInput.subscribe,
    draftInput.snapshot,
  );
  const photo = controls.photo;
  const cleanupOwner = useMemo(
    () =>
      photo.cleanupOwner
        ? { recovery: photo.cleanupOwner, draftActivation, draftInput }
        : undefined,
    [draftActivation, draftInput, photo.cleanupOwner],
  );
  // Unlike a pending cleanup group, this activation expires on route loss
  // even when the same route/session is restored between two React paints.
  const isCleanupCurrent = () =>
    draftInput.owns(draftActivation) && photo.isCleanupCurrent();
  const overviewDock = useContext(OverviewComposerOmitsFooter);
  const references = useContext(ReferencePickerEnabled);
  const { documents } = store.directPhotoDrafts;
  useSyncExternalStore(documents.subscribe, documents.version);
  const props = {
    ...controls,
    photo: cleanupOwner
      ? {
          ...photo,
          cleanupOwner,
          isCleanupCurrent,
          onRetryCleanup: () => {
            if (isCleanupCurrent()) photo.onRetryCleanup();
          },
        }
      : photo,
    trailingAction:
      extraAction || onOpenHistory ? (
        <>
          {onOpenHistory && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={getRagConversationCopy().sessions}
              style={styles.action}
              testID="conversation-composer-history"
              onPress={() => {
                if (isEntryCurrent?.() === false) return;
                // History uses its own navigation surface; leave the unsent draft in the store.
                Keyboard.dismiss();
                onOpenHistory();
              }}
            >
              <View
                pointerEvents="none"
                style={overviewDock && styles.overviewHistoryGlyph}
              >
                <AppSymbol
                  name="clock.arrow.circlepath"
                  color={appColors.text}
                />
              </View>
            </Pressable>
          )}
          {extraAction}
          {controls.trailingAction}
        </>
      ) : (
        controls.trailingAction
      ),
    session,
    store,
    isEntryCurrent,
    cancelling: session.requestActivity?.stage === 'cancelling',
    disabled: conversationComposerDisabled(session, store.continuous),
    compact,
    maximumInputHeight,
    preflightError,
    onChangeText: (value: string) => draftInput.write(draftActivation, value),
  };
  // A held document stays visible also where none can be chosen or sent now;
  // the Send there is refused instead of leaving without it.
  if (references && (referenceRevision !== undefined || documents.all()[0]))
    return (
      <AttachmentChooserEnabled.Provider value>
        <ConversationRecordingComposer
          {...props}
          key={JSON.stringify([id, referenceRouteKey, referenceRevision])}
          unified
          ordinaryEntry
          routeKey={referenceRouteKey}
          modelRevision={referenceRevision}
          send={onSend}
          prepare={prepareVisitQuestions}
        />
      </AttachmentChooserEnabled.Provider>
    );
  return (
    <ConversationSteeringComposer
      {...props}
      onSend={composerSendWithReportBookmark(
        store,
        id,
        isEntryCurrent,
        onSend,
        prepareVisitQuestions,
      )}
      onCancel={() => store.cancel(id)}
    />
  );
}

const styles = StyleSheet.create({
  // Move the glyph toward Voice, not the separate touch target.
  overviewHistoryGlyph: { marginStart: appSpacing.xxl },
  action: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
