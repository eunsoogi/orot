import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { isOnDeviceAppDataProvider } from '../agent/execution/appDataModelAllowlist';
import { createRecordRepository } from '@orot/storage';
import {
  resolveSelectedAiProvider,
  type OnDeviceSelectionWitness,
} from '../aiFeatures/integration/provider';
import { watchEncounterOperation } from '../encounterReview/encounterOperation';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { commitRecordingTitle } from './recordingTitleCommit';
import {
  buildRecordingTitleRequest,
  invokeRecordingTitleModel,
} from './recordingTitleRequest';
import { responseTitle } from './recordingTitleResponse';
import { readRecordingTitleSnapshot } from './recordingTitleSnapshot';

function captureSelectionWitness(): OnDeviceSelectionWitness | undefined {
  const isCurrent = providerSelectionStore.liveWitness();
  return isCurrent
    ? {
        isCurrent,
        subscribe: listener =>
          providerSelectionStore.subscribeChanges(listener),
      }
    : undefined;
}

/** Explicit proposal only. Uses the exact selected conversation model with no
 * fallback; remote models require live conversation-slot consent scoped to the
 * single selected recording transcript snapshot. */
export function createRecordingTitleGeneration({
  resolve = resolveSelectedAiProvider,
  readSelection = () => providerSelectionStore.load(),
  watchSelection = captureSelectionWitness,
  storage = () => import('../storage/secureDatabase'),
}: {
  resolve?: typeof resolveSelectedAiProvider;
  readSelection?: typeof providerSelectionStore.load;
  watchSelection?: () => OnDeviceSelectionWitness | undefined;
  storage?: () => Promise<
    Pick<
      typeof import('../storage/secureDatabase'),
      'openLocalAgentMemoryDatabase' | 'isCurrentLocalAgentMemoryDatabase'
    >
  >;
} = {}) {
  return async (
    id: string,
    signal: AbortSignal,
    ownerCurrent: () => boolean,
    keepSettled = false,
    consent?: ExecutionConsentPort,
  ) => {
    let offered = false;
    let used = false;
    const protection = watchEncounterOperation(signal, ownerCurrent);
    if (!protection) return;
    const unsubscribes: (() => void)[] = [];
    const dispose = () => {
      for (const stop of unsubscribes.splice(0)) stop();
      protection.dispose();
    };
    try {
      if (!(await protection.confirm())) return;
      const selectionWitness = watchSelection();
      if (!selectionWitness?.isCurrent()) return;
      unsubscribes.push(
        selectionWitness.subscribe(() => {
          if (!selectionWitness.isCurrent()) dispose();
        }),
      );
      const choice = await readSelection();
      if (
        !choice ||
        !selectionWitness.isCurrent() ||
        !(await protection.confirm())
      )
        return;
      const selected = await resolve();
      if (
        selected.status !== 'ready' ||
        selected.selection.providerId !== selected.provider.id ||
        selected.option.provider.id !== selected.provider.id ||
        choice.providerId !== selected.provider.id ||
        selected.selection.modelId !== selected.modelId ||
        choice.modelId !== selected.modelId ||
        selected.option.modelId !== selected.modelId
      )
        return;
      if (selected.remoteProcessing) {
        if (
          selected.option.privacyBoundary !== 'selected-context-remote' ||
          !consent
        )
          return;
      } else {
        if (
          selected.option.privacyBoundary !== 'on-device' ||
          !isOnDeviceAppDataProvider(selected.provider.id) ||
          !selected.onDeviceSelectionWitness?.isCurrent()
        )
          return;
        const localWitness = selected.onDeviceSelectionWitness;
        unsubscribes.push(
          localWitness.subscribe(() => {
            if (!localWitness.isCurrent()) dispose();
          }),
        );
      }
      const secure = await storage();
      const db = await secure.openLocalAgentMemoryDatabase();
      const repo = createRecordRepository(db);
      let grantCurrent: () => boolean = () => true;
      const current = () =>
        !signal.aborted &&
        !protection.signal.aborted &&
        ownerCurrent() &&
        selectionWitness.isCurrent() &&
        (selected.onDeviceSelectionWitness?.isCurrent() ?? true) &&
        grantCurrent() &&
        secure.isCurrentLocalAgentMemoryDatabase(db);
      const confirm = async () =>
        current() && (await protection.confirm()) && current();
      const read = () =>
        repo.transaction((writer, sql) =>
          readRecordingTitleSnapshot(writer, sql, id, current),
        );
      if (!(await confirm())) return;
      const original = await read();
      if (!original || !(await confirm())) return;
      const exact = JSON.stringify(original);
      const request = buildRecordingTitleRequest(
        original.segments.map(item => item.text),
        selected.provider.capabilities.structuredOutput,
      );
      const reply = await invokeRecordingTitleModel({
        id,
        selected,
        request,
        exact,
        signal: protection.signal,
        consent,
        current,
        confirm,
        readSnapshot: read,
        onGrant(isCurrent, subscribeInvalidation) {
          grantCurrent = isCurrent;
          unsubscribes.push(
            subscribeInvalidation(() => {
              if (!isCurrent()) dispose();
            }),
          );
        },
      });
      if (!reply) return;
      const title = responseTitle(reply);
      if (
        !title ||
        !(await confirm()) ||
        JSON.stringify(await read()) !== exact ||
        !(await confirm())
      )
        return;
      if (keepSettled) {
        const clear = subscribeLocalDataClear(dispose);
        const remove = subscribeLocalSourceDeletion(dispose);
        protection.signal.addEventListener(
          'abort',
          () => {
            clear();
            remove();
          },
          { once: true },
        );
      }
      offered = true;
      return {
        title,
        signal: protection.signal,
        discard() {
          used = true;
          dispose();
        },
        async save() {
          if (used) return false;
          used = true;
          try {
            return await commitRecordingTitle(
              repo,
              id,
              title,
              confirm,
              async (writer, sql) => {
                const candidate = await readRecordingTitleSnapshot(
                  writer,
                  sql,
                  id,
                  current,
                );
                return candidate && JSON.stringify(candidate) === exact
                  ? candidate.source
                  : undefined;
              },
            );
          } catch {
            return false;
          } finally {
            dispose();
          }
        },
      };
    } catch {
      return;
    } finally {
      if (!offered) dispose();
    }
  };
}
export const generateRecordingTitle = createRecordingTitleGeneration();
