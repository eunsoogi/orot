import { t } from '../../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment } from '@orot/domain';
import type { AiWorkflowObserver } from '../../agent/workflowActivity';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import type {
  AppointmentViewState,
  SaveReviewedQuestionsResult,
  EvidenceCaveat,
  NextVisitQuestion,
} from '../../nextVisitQuestions';
import { nextVisitQuestionsCopy as copy } from '../../nextVisitQuestions/copy';
import type { NextVisitQuestionsRouteProps } from './NextVisitQuestionsRoute.types';
import { defaultVisitQuestionRouteOperations } from './visitQuestionsRouteOperations';
import {
  sameVisitQuestionSelection,
  visitQuestionsProviderState,
} from './nextVisitQuestionsRoutePresentation';
import { useVisitQuestionSourceOpener } from './useVisitQuestionSourceOpener';
import { boundedVisitGeneration } from './boundedVisitGeneration';
import { reportModelSelectionFailure } from './reportModelSelectionFailure';
import { useProviderSelection } from '../../nextVisitQuestions/loadProviderState';
import { useSavedVisitQuestionsRead } from './useSavedVisitQuestionsRead';

/** Owns the async appointment, provider, citation and save state behind the screen. */
export function useNextVisitQuestionsRoute(
  props: NextVisitQuestionsRouteProps,
) {
  const {
    confirmConsent,
    consent,
    loadSavedVisitQuestions,
    onOpenProviderSelection,
    resolveSelectedAi,
    resolveSource,
    generatedArtifactTools,
    selectedAiRevision,
  } = props;
  const { onOpenSource, rememberValidator, captureValidator } =
    useVisitQuestionSourceOpener(props);
  const operationsOverride = props.operations;
  const operations = useMemo(
    () => ({ ...defaultVisitQuestionRouteOperations, ...operationsOverride }),
    [operationsOverride],
  );
  const [appointment, setAppointment] = useState<AppointmentViewState>({
    status: 'loading',
  });
  const [saveNotice, setSaveNotice] = useState('');
  const appointmentRequest = useRef(0);
  const generationRequest = useRef(0);
  const resolveVisitProvider = useCallback(
    () =>
      props.readOnly
        ? resolveSelectedAi()
        : resolveSelectedAi(undefined, { kind: 'report' }),
    [props.readOnly, resolveSelectedAi],
  );
  const {
    provider,
    setProvider,
    openProviderSelection,
    invalidateProviderLookup,
  } = useProviderSelection(
    resolveVisitProvider,
    visitQuestionsProviderState,
    selectedAiRevision,
    generationRequest,
    onOpenProviderSelection,
  );
  const refreshAppointment = useCallback(async () => {
    const request = ++appointmentRequest.current;
    // Reentry refreshes the current appointment without erasing a draft for an unchanged visit.
    setAppointment(current =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    setSaveNotice('');
    try {
      const current = await operations.loadAppointment(
        new Date().toISOString(),
      );
      // Ignore an older lookup after the user retries the current appointment.
      if (appointmentRequest.current !== request) return;
      setAppointment(
        current
          ? { status: 'ready', appointment: current }
          : { status: 'empty' },
      );
    } catch {
      if (appointmentRequest.current === request)
        setAppointment({ status: 'error', message: copy.appointment.error });
    }
  }, [operations]);
  useEffect(() => {
    refreshAppointment().catch(() => undefined);
  }, [refreshAppointment]);
  const appointmentId =
    appointment.status === 'ready' ? appointment.appointment.id : null;
  const { savedQuestions, retrySavedQuestions } = useSavedVisitQuestionsRead(
    appointmentId,
    loadSavedVisitQuestions,
  );
  const onGenerate = useCallback(
    async (
      currentAppointment: Appointment,
      selection: { providerId: string; modelId: string },
      signal: AbortSignal,
      observer?: AiWorkflowObserver,
    ) => {
      const request = ++generationRequest.current;
      // This lookup owns provider state unless a newer refresh supersedes it.
      invalidateProviderLookup();
      return boundedVisitGeneration(signal, async activeSignal => {
        try {
          // Re-resolve before inference; a stale screen selection cannot authorize a changed provider.
          const resolved = await resolveSelectedAi(undefined, {
            kind: 'report',
            signal: activeSignal,
            isCurrent: () => request === generationRequest.current,
          });
          if (activeSignal.aborted || request !== generationRequest.current)
            return { status: 'cancelled' as const };
          setProvider(visitQuestionsProviderState(resolved));
          if (resolved.status !== 'ready') {
            return {
              status: 'provider_unavailable' as const,
              message:
                resolved.status === 'selection-required'
                  ? copy.provider.unselected
                  : (reportModelSelectionFailure(resolved.providerErrorCode) ??
                    copy.generation.providerUnavailable),
            };
          }
          if (!sameVisitQuestionSelection(selection, resolved.selection)) {
            return {
              status: 'provider_unavailable' as const,
              message: copy.generation.providerChanged,
            };
          }
          const result = await operations.generate({
            appointment: currentAppointment,
            selectedAi: resolved,
            confirmConsent,
            consent,
            signal: activeSignal,
            ...(generatedArtifactTools ? { generatedArtifactTools } : {}),
            ...(observer ? { observer } : {}),
          });
          if (activeSignal.aborted || request !== generationRequest.current)
            return { status: 'cancelled' as const };
          if (result.status === 'ready') {
            rememberValidator(result.validateSource);
            return {
              status: 'ready' as const,
              questions: result.questions,
              caveats: result.caveats,
              // App-written photo and meal lines stay through review and save.
              ...(result.localNotices?.length
                ? { localNotices: result.localNotices }
                : {}),
            };
          }
          if (result.status === 'refresh_required')
            refreshAppointment().catch(() => undefined);
          return result;
        } catch {
          if (activeSignal.aborted || request !== generationRequest.current)
            return { status: 'cancelled' as const };
          return {
            status: 'unavailable' as const,
            message: copy.generation.genericError,
          };
        }
      });
    },
    [
      operations,
      generatedArtifactTools,
      confirmConsent,
      consent,
      rememberValidator,
      resolveSelectedAi,
      refreshAppointment,
      invalidateProviderLookup,
      setProvider,
    ],
  );

  const onSaveReviewedQuestions = useCallback(
    async (
      currentAppointment: Appointment,
      questions: readonly NextVisitQuestion<VisitQuestionEvidenceItem>[],
      caveats: readonly EvidenceCaveat[],
      expectedSavedQuestions: readonly {
        readonly id: string;
        readonly revision: string;
      }[],
      generationMetadata?: import('../../nextVisitQuestions/types').VisitQuestionGenerationMetadata,
    ): Promise<SaveReviewedQuestionsResult<VisitQuestionEvidenceItem>> => {
      setSaveNotice('');
      const validateEarlier = captureValidator();
      try {
        const result = await operations.save({
          appointment: currentAppointment,
          questions,
          caveats,
          expectedSavedQuestions,
          generationMetadata,
          resolveSource,
          validateGeneratedArtifact: validateEarlier ?? undefined,
        });
        // Saved questions keep the citations that an earlier context registered.
        rememberValidator(
          async (reference, signal) =>
            (await result.validateSource(reference, signal)) ||
            (!signal.aborted &&
              Boolean(await validateEarlier?.(reference, signal))),
        );
        return {
          questions: result.questions,
          caveats: result.caveats,
          memoryStatus: result.memoryStatus,
        };
      } catch (error) {
        // Leave the draft visible when its appointment or source citation fails save-time validation.
        setSaveNotice(t('nextVisit.save.sourceChanged'));
        throw error;
      }
    },
    [operations, rememberValidator, resolveSource, captureValidator],
  );

  return {
    appointment,
    onGenerate,
    onOpenSource,
    onRetrySavedQuestions: retrySavedQuestions,
    onSaveReviewedQuestions,
    openProviderSelection,
    refreshAppointment,
    saveNotice,
    provider,
    savedQuestions,
  };
}
