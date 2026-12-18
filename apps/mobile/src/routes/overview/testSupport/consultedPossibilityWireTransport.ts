import { installNativeModule } from '../../../../test-support/installNativeModule';
import type { SqlDatabase } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';
import { window } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { appleContextTokenCounter } from '../../../providers/apple/contextTokenCounter';
import { appleFoundationModelsNativeBridge } from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { nativeLikeTokenCounter } from '../../../providers/apple/testSupport/nativeLikeTokenCounter';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  calfNote,
  expectEmptyScoutWire,
  type ConsultedWireMode,
  unsupportedSparseAnswer,
} from './consultedSparseFactsFixture';
function json(value: JsonObject): LanguageModelResponse {
  return {
    text: JSON.stringify(value),
    structuredOutput: value,
    finishReason: 'complete',
    toolCalls: [],
  };
}

/** Substitute only the native transport and count return in this model-free
 * entry proof. The actual app adapter, serializer and counter owner stay live. */
export function consultedPossibilityWireTransport(mode: ConsultedWireMode) {
  const count = jest
    .spyOn(appleContextTokenCounter, 'countPieces')
    .mockImplementation(nativeLikeTokenCounter().countPieces);
  const native = { contextWindowTokens: 8192, nativeContextAdmission: true };
  jest
    .spyOn(appleFoundationModelsNativeBridge, 'getAvailability')
    .mockResolvedValue({ status: 'available', ...native });
  const wires: ReturnType<typeof serializeAppleRequest>[] = [];
  const sequence: string[] = [];
  let checkEmptyScout: ((outcomes: readonly string[]) => void) | undefined;
  let active: { id: string; callId: string } | undefined;
  const callId = 'overview-authorized-read';
  let current = true;
  const retire = jest
    .spyOn(appleFoundationModelsNativeBridge, 'retireToolCallback')
    .mockImplementation(async (id, retired) => {
      expect(active).toEqual({ id, callId: retired });
      sequence.push('retire');
      if (mode === 'revoked-before-write') current = false;
      active = undefined;
      return mode === 'deadline' ? 'deadline' : 'drained';
    });
  const cancel = jest
    .spyOn(appleFoundationModelsNativeBridge, 'cancel')
    .mockImplementation(id => {
      if (id !== active?.id) return;
      sequence.push('cancel');
      active = undefined;
    });
  let opening = 0;
  const nativeReply: typeof appleFoundationModelsNativeBridge.generate = async (
    request,
    id,
    analysisWindow,
  ) => {
    const wire = serializeAppleRequest(request, analysisWindow);
    if (analysisWindow === undefined) {
      expect(wire.nativeTools).toHaveLength(0);
      return {
        text: opening++ ? 'ALLOW' : '기록을 먼저 확인할게요.',
        finishReason: 'complete',
        toolCalls: [],
      };
    }
    expect(active).toBeUndefined();
    expect(wire.nativeToolCalls).toHaveLength(0);
    expect(wire.nativeToolResults).toHaveLength(0);
    wires.push(wire);
    if (wire.nativeToolChoice === 'required') {
      expect(wire.nativeTools[0]?.parameters).toMatchObject({
        properties: [{ name: 'topics' }, { name: 'detail' }],
      });
      expect(wire.nativeTools[0]?.description).not.toContain('doseHistory');
      if (mode === 'sdk-refusal') {
        sequence.push('sdk-refusal');
        throw Object.assign(new Error('Synthetic SDK refusal'), {
          code: 'SAFETY_REFUSAL',
        });
      }
      active = { id, callId };
      sequence.push('callback');
      return {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: callId,
            name: 'local-health-context',
            arguments: {
              topics: [
                mode === 'no-observed-facts' ? 'medications' : 'measurements',
              ],
              ...(mode === 'unsolicited-period' ? { window } : {}),
            },
          },
        ],
      };
    }
    if (request.responseFormat?.sourceAttribution === 'application') {
      if (mode === 'result' || mode === 'stock-unbound-facts') {
        expect(wire.instructions).toContain('증상이 언제, 어떤 상황에서');
        expect(wire.prompt).toContain(calfNote);
        expect(wire.prompt).not.toContain('심리적');
        expect(JSON.stringify(wire.schema)).toContain('symptom_timing');
        expect(wire.prompt).not.toMatch(
          /follow-up tools|answerRequirements|temporalRequirements/iu,
        );
      }
      if (mode === 'stock-rich')
        expect(wire.instructions).toContain(
          '이 기록만으로 원인을 구분하기 어려워요.',
        );
      sequence.push(
        wires.length === 1 || !mode.startsWith('stock-') ? 'write' : 'repair',
      );
      if (
        mode === 'stock-retired-during-write' ||
        mode === 'stock-native-unready-retired'
      )
        current = false;
      if (mode.startsWith('stock-native-'))
        throw Object.assign(new Error('Synthetic native analysis limit'), {
          code: 'CONTEXT_LIMIT_EXCEEDED',
          ...(mode === 'stock-native-overflow'
            ? {}
            : { userInfo: { status: 'modelNotReady' } }),
        });
      if (mode === 'final-refusal' || mode === 'stock-final-refusal')
        throw Object.assign(new Error('Synthetic SDK refusal'), {
          code: 'SAFETY_REFUSAL',
        });
      return json({
        type: 'result',
        value: {
          answerKind: 'grounded',
          ...(mode === 'result' || mode === 'stock-unsupported-focus'
            ? { focus: 'symptom_timing' }
            : mode === 'stock-unbound-facts'
              ? unsupportedSparseAnswer
              : answer),
        },
      });
    }
    sequence.push('scout');
    if (mode === 'stock-no-observations') {
      checkEmptyScout = outcomes =>
        expectEmptyScoutWire(wire.toolNames, request, outcomes);
      return json({ decision: 'needs_another_read' });
    }
    return json(
      mode.startsWith('stock-') || mode === 'result'
        ? { decision: 'needs_another_read' }
        : wires.length === 1
          ? { tool: 'local-health-context' }
          : {
              decision:
                mode === 'no-observed-facts'
                  ? 'needs_another_read'
                  : 'ready_to_finalize',
            },
    );
  };
  jest
    .spyOn(appleFoundationModelsNativeBridge, 'generate')
    .mockImplementation(nativeReply);
  jest
    .spyOn(appleFoundationModelsNativeBridge, 'stream')
    .mockImplementation(async function* (request, id, analysisWindow) {
      yield {
        type: 'completed',
        response: await nativeReply(request, id, analysisWindow),
      };
    });
  return {
    wires,
    count,
    native,
    sequence,
    retire,
    cancel,
    expectEmptyScout(outcomes: readonly string[]) {
      expect(checkEmptyScout).toBeDefined();
      checkEmptyScout?.(outcomes);
    },
    isCurrent: () => current,
    withdraw: () => {
      current = false;
    },
  };
}

/** Keep the production reader identity, moving-window receipt and exact SQL.
 * The only substitution here is the fixed synthetic clock used by availability. */
export function consultedPossibilityLocalEvidence(database: SqlDatabase) {
  const local = createLocalEvidenceData(database);
  const resolveHealthContextWindow = jest.fn((signal?: AbortSignal) =>
    local.resolveHealthContextWindow!(
      signal,
      window.toExclusive,
      window.timeZone,
    ),
  );
  return { ...local, resolveHealthContextWindow };
}

/** Read exactly the existing content-free opt-in diagnostic bridge in the
 * mounted host simulation. A completed wait only means it ended. */
export function consultedPossibilityPhaseDiagnostics() {
  const report = jest.fn();
  const restore = installNativeModule('OrotProviderDiagnostics', {
    enabled: true,
    report,
  });
  return {
    restore,
    expectStages(events: readonly string[]) {
      const phases = events.flatMap(event => {
        if (event === 'scout') return ['staged_consulted_scout_wait'];
        if (event === 'callback' || event === 'sdk-refusal')
          return ['staged_consulted_read_wait'];
        if (event === 'write') return ['staged_consulted_writer_wait'];
        if (event === 'repair') return ['response_correction'];
        return [];
      });
      expect(
        report.mock.calls.filter(
          ([feature, stage]) =>
            feature === 'rag' &&
            typeof stage === 'string' &&
            (stage === 'response_correction' ||
              (stage.startsWith('staged_consulted_') &&
                stage.endsWith('_wait'))),
        ),
      ).toEqual(
        phases.flatMap(stage => [
          ['rag', stage, 'started'],
          ['rag', stage, 'completed'],
        ]),
      );
    },
  };
}
