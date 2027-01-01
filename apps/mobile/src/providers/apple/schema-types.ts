import type { ToolCall, ToolCallResult } from '@orot/model-runtime';

export type AppleNativeSchema =
  | { readonly kind: 'number' | 'boolean' }
  | {
      readonly kind: 'string';
      readonly guide?: 'visitIsoInstant';
    }
  | { readonly kind: 'integer'; readonly minimum?: number }
  | {
      readonly kind: 'enum';
      readonly name: string;
      readonly description?: string;
      readonly values: readonly string[];
    }
  | {
      readonly kind: 'array';
      readonly item: AppleNativeSchema;
      readonly minimumElements?: number;
      readonly maximumElements?: number;
    }
  | {
      readonly kind: 'object';
      readonly name: string;
      readonly description?: string;
      readonly properties: readonly {
        readonly name: string;
        readonly schema: AppleNativeSchema;
        readonly optional: boolean;
        readonly description?: string;
      }[];
    }
  | {
      readonly kind: 'union';
      readonly name: string;
      readonly description?: string;
      readonly choices: readonly AppleNativeSchema[];
    };

export interface AppleNativeRequest {
  readonly modelRoute?: 'private-cloud-compute';
  /** Host-supplied local admission bound, never included in model messages. */
  readonly analysisContextWindow?: number;
  readonly freshLookupSession?: true;
  readonly profile?: 'recap-transformation';
  readonly instructions: string;
  /** Selected only by a real SDK session with registered native tools. */
  readonly nativeToolInstructions?: string;
  readonly prompt: string;
  readonly mode: 'text' | 'structured' | 'tools' | 'mixed';
  readonly schema?: AppleNativeSchema;
  readonly toolNames: readonly string[];
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  // Native SDK tools are registered independently of the legacy Simulator mock response.
  readonly nativeTools: readonly {
    readonly name: string;
    readonly description: string;
    readonly parameters: AppleNativeSchema;
  }[];
  readonly nativeResponseSchema?: AppleNativeSchema;
  readonly nativeToolChoice: 'auto' | 'required';
  readonly nativeToolCalls: readonly ToolCall[];
  readonly nativeToolResults: readonly ToolCallResult[];
  /** Continue or build the one kept session. `prompt` then has only new input. */
  readonly kept?: {
    readonly session: string;
    /** Read once: response format, standing notes and small-task instructions. */
    readonly base: string;
    /** Short finished exchanges in that format, as [question, answer]. */
    readonly examples: readonly (readonly [string, string])[];
    readonly history: readonly string[];
  };
  /** Run beside the conversation in this kept session, without its history. */
  readonly keptAside?: string;
  /** Set only when a transcript page is sent once more after a cut reply. It holds the
   * lookup of that request, which is already answered: no native call waits for it. */
  readonly pageRepeat?: Pick<
    AppleNativeRequest,
    'nativeToolCalls' | 'nativeToolResults'
  >;
}
