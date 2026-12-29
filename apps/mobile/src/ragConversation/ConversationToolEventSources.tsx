import {
  ToolSourceLockedError,
  tryOpenPersonalSource,
  toolSourceScope,
  PersonalToolSourceRoute,
} from './personalToolSourceRoute';
import { beginSourceOpenTiming } from '../providers/sourceOpenDiagnostic';
import { waitForPublicSourcePresentation } from './publicSourcePresentation';
import {
  PublicToolSourceSheet,
  type PublicToolSourceChoice,
  type PublicToolSourceSheetState,
} from './PublicToolSourceSheet';
import { useContext, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, View, type PressableProps } from 'react-native';
import type {
  ConversationToolEvent,
  EvidenceReference,
  ToolSourceReference,
} from '@orot/agent-runtime';
import type { ResolveConversationToolSource } from './personalToolSourceRoute';
import { verifiedPublicToolSourceChoices } from './verifiedPublicToolSourceChoices';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { styles } from './ConversationScreen.styles';
import {
  sourceKey,
  sourceKindLabel,
  withoutSourceKey,
} from './ConversationToolEventPresentation';
import { ToolSourceError, type ToolSourceErrors } from './ToolSourceError';
export type { ResolveConversationToolSource } from './personalToolSourceRoute';
/** Resolve persisted references at the user's action boundary before opening any source. */
export function ConversationToolEventSources({
  event,
  sessionId,
  durableMessageId,
  resolveToolSource,
  onOpenSource,
  onLinkError,
  allowSourceActions,
  sourceStyle = styles.toolEventSource,
}: {
  readonly event: ConversationToolEvent;
  readonly sessionId: string | null;
  readonly durableMessageId: string | undefined;
  readonly resolveToolSource?: ResolveConversationToolSource;
  readonly onOpenSource: (reference: EvidenceReference) => void;
  readonly onLinkError: () => void;
  readonly allowSourceActions: boolean;
  readonly sourceStyle?: PressableProps['style'];
}) {
  const openPersonal = useContext(PersonalToolSourceRoute);
  const [resolving, setResolving] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<ToolSourceErrors>({});
  const [sheet, setSheet] = useState<PublicToolSourceSheetState | null>(null);
  const publicOperation = useRef<AbortController | null>(null);
  const close = () => {
    publicOperation.current?.abort();
    publicOperation.current = null;
    sheet?.timing?.retire();
    if (sheet) setResolving(current => withoutSourceKey(current, sheet.key));
    setSheet(null);
  };
  const activeControllers = useRef(new Map<string, AbortController>());
  const sourceIdentity = JSON.stringify(event.sources);
  useEffect(() => {
    const controllers = activeControllers.current;
    setSheet(null);
    setResolving(new Set());
    return () => {
      // A hidden row or changed session cannot finish an old source navigation.
      controllers.forEach(controller => controller.abort());
      controllers.clear();
      publicOperation.current = null;
    };
  }, [
    allowSourceActions,
    sessionId,
    event.operationRunId,
    event.callId,
    durableMessageId,
    sourceIdentity,
  ]);
  const openSource = async (
    source: ToolSourceReference,
    selectedWebSource?: PublicToolSourceChoice,
  ) => {
    if (
      !allowSourceActions ||
      !sessionId ||
      !durableMessageId ||
      !resolveToolSource
    )
      return;
    const scope = toolSourceScope(
      sessionId,
      durableMessageId,
      event,
      source,
      resolveToolSource,
    );
    if (tryOpenPersonalSource(openPersonal, resolveToolSource, source, scope))
      return;
    const key = sourceKey(source);
    const external = source.sourceKind === 'external_medical';
    // The React busy state may not have committed before the next press.
    if (external ? publicOperation.current : activeControllers.current.has(key))
      return;
    const controller = new AbortController();
    const timing = !selectedWebSource
      ? beginSourceOpenTiming(
          controller.signal,
          external ? 'source_open_public_tap' : 'source_open_local_tap',
        )
      : undefined;
    const presentation =
      external && !selectedWebSource
        ? waitForPublicSourcePresentation(controller.signal)
        : undefined;
    if (external) {
      publicOperation.current = controller;
      setSheet(current =>
        selectedWebSource && current?.key === key
          ? { ...current, opening: true }
          : { key, timing, onPresented: presentation?.shown },
      );
    }
    activeControllers.current.set(key, controller);
    setResolving(current => new Set(current).add(key));
    setErrors(current => ({ ...current, [key]: undefined }));
    const { signal } = controller;
    try {
      // Let the empty public sheet commit before synchronous source validation.
      if (presentation && !(await presentation.ready)) return;
      if (signal.aborted) return;
      const verified = await resolveToolSource(source, signal, scope);
      if (signal.aborted) return;
      if (!verified) throw new Error('Source validation failed.');
      if (external) {
        const choices = verifiedPublicToolSourceChoices(verified);
        if (!choices?.length)
          throw new Error('Public source validation failed.');
        timing?.mark('source_open_public_proof');
        if (selectedWebSource) {
          const current = choices.find(
            choice =>
              choice.title === selectedWebSource.title &&
              choice.url === selectedWebSource.url,
          );
          if (!current) throw new Error('Public source changed.');
          await Linking.openURL(current.url);
        }
        if (!controller.signal.aborted)
          setSheet(current => ({ key, choices, timing: current?.timing }));
      } else {
        timing?.mark('source_open_local_admission');
        onOpenSource(verified);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (external)
          setSheet(current => ({
            key,
            failed: true,
            timing: current?.timing,
          }));
        else {
          setErrors(current => ({ ...current, [key]: error }));
          // The row already says that the press can be repeated.
          if (!(error instanceof ToolSourceLockedError)) onLinkError();
        }
      }
    } finally {
      if (activeControllers.current.get(key) === controller)
        activeControllers.current.delete(key);
      if (publicOperation.current === controller)
        publicOperation.current = null;
      if (!controller.signal.aborted)
        setResolving(current => withoutSourceKey(current, key));
    }
  };
  return (
    <View style={styles.toolEventSection}>
      <Text style={styles.toolEventSectionLabel}>
        {t('ragConversation.tool.sources')}
      </Text>
      {event.sources.length ? (
        event.sources.map(source => {
          const key = sourceKey(source);
          const busy = resolving.has(key);
          const canOpen =
            allowSourceActions &&
            !!sessionId &&
            !!durableMessageId &&
            !!resolveToolSource;
          return (
            <View key={key} style={styles.toolEventSourceGroup}>
              {canOpen ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t('ragConversation.tool.openSource')} ${sourceKindLabel(source.sourceKind, event.toolName)}`}
                  accessibilityState={{ busy, disabled: busy }}
                  disabled={busy}
                  onPress={() => {
                    openSource(source);
                  }}
                  style={sourceStyle}
                >
                  <Text style={styles.sourceText}>
                    {sourceKindLabel(source.sourceKind, event.toolName)}{' '}
                    {busy
                      ? t('ragConversation.tool.verifyingSource')
                      : t('ragConversation.tool.openSource')}
                  </Text>
                </Pressable>
              ) : (
                <Text style={styles.toolEventValue}>
                  {sourceKindLabel(source.sourceKind, event.toolName)}
                </Text>
              )}
              <ToolSourceError error={errors[key]} />
            </View>
          );
        })
      ) : (
        <Text style={styles.toolEventValue}>
          {t('ragConversation.tool.sourcesUnavailable')}
        </Text>
      )}
      {sheet ? (
        <PublicToolSourceSheet
          state={sheet}
          destination={sourceKindLabel('external_medical', event.toolName)}
          // Public web already includes “source” in its accessible name.
          showSourceSuffix={event.toolName !== 'public-web-search'}
          close={close}
          open={choice => {
            const source = event.sources.find(
              item => sourceKey(item) === sheet.key,
            );
            if (source) openSource(source, choice);
          }}
        />
      ) : null}
    </View>
  );
}
