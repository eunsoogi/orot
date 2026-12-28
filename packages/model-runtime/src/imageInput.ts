import type { LanguageModelProvider, ProviderError, StructuredOutputFormat } from './contracts';
import type { MediaToolTurnPort } from './mediaToolTurn';

/**
 * Provider-neutral image input contract shared by every feature that sends photos
 * to the selected model (meal menu lookup first). Feature code asks one question,
 * "can this exact provider instance take these photos now?", and never branches on
 * vendor or model names. Each adapter keeps its own wire serialization, admission
 * and transport; this contract only carries already normalized, metadata-free
 * JPEGs and an approved instruction or caption.
 *
 * Holding a port is not consent. Callers keep their own disclosed consent scope and
 * call `send` only after it is granted.
 */
export type ImageInputDestination = 'on-device' | 'remote';

/**
 * `model-unsupported`: the exact model on this OS cannot see images.
 * `unavailable`: the model could, but the app integration, OS route or account is
 * not usable right now. The two must stay distinct so the user is not told the
 * model is blind when only the connection is missing.
 */
export type ImageInputSupport = 'supported' | 'model-unsupported' | 'unavailable';

/** A failed photo request. `answered` is set only when the service itself replied with the
 * error; without it no reply arrived, so a cut-off request can be told from an answered one. */
export type ImageInputFailure = ProviderError & { readonly answered?: true };

export interface ImageInputRequest {
  /** An instruction or caption of at most 4000 characters, without history. */
  readonly text: string;
  /** An optional feature-owned JSON format, only sent to an exact model that supports it. */
  readonly responseFormat?: StructuredOutputFormat;
  /** One to three bounded inline JPEGs, already normalized and free of metadata. */
  readonly jpegBase64s: readonly string[];
  readonly signal: AbortSignal;
  /** Selection, account, owner and consent fence, sampled up to the native start. */
  readonly isCurrent: () => boolean;
  /** Account adapters call this once after credential lookup, immediately before
   * transport. A false result refuses the handoff without sending any bytes. */
  readonly beforeNativeStart?: () => boolean;
  /** Optional observer for closed failure codes; the send still resolves `null`. */
  readonly onFailure?: (error: ImageInputFailure) => void;
}

export interface ImageInputPort {
  /** The exact model this port sends to; a different selected model never matches. */
  readonly model: string;
  readonly structuredOutput?: true;
  /** Whether photo bytes stay on this device or go to the disclosed recipient. */
  readonly destination: ImageInputDestination;
  /** Optional runtime check of the exact model, OS and transport. Absent means
   * the port was only bound after its catalog declared image input. */
  support?(): Promise<ImageInputSupport>;
  /** Resolves the model's text, or `null` after any failure or cancellation. */
  send(request: ImageInputRequest): Promise<string | null>;
  /** Present only when the adapter can continue a turn after a tool call
   * without sending the photos again. Absent means the port cannot take tools. */
  readonly toolTurns?: MediaToolTurnPort<Omit<ImageInputRequest, 'responseFormat'>>;
}

const ports = new WeakMap<LanguageModelProvider, ImageInputPort>();

/** Binds by provider instance: a copied or synthetic provider with the same id
 * cannot inherit a platform image route. */
export function bindImageInputPort(provider: LanguageModelProvider, port: ImageInputPort) {
  // Account adapters retain this exact identity alongside the approved recipient.
  // A later binding cannot inherit the original account's permission.
  const bound = Object.freeze({ ...port });
  ports.set(provider, bound);
  return bound;
}

export function boundImageInputPort(provider: LanguageModelProvider): ImageInputPort | undefined {
  return ports.get(provider);
}
