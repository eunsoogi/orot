import { optionalNativeModule } from '../native/requireNativeModule';
import type {
  NativeSpeechTranscriptionBridge,
  NativeSpeechTranscriptionRequest,
  NativeSpeechTranscriptionResponse,
  NativeRecordingTranscriptionRequest,
  SpeechAvailability,
} from './types';

interface NativeSpeechModule {
  getAvailability(language: string): Promise<SpeechAvailability>;
  transcribeAudio(
    request: NativeSpeechTranscriptionRequest,
  ): Promise<NativeSpeechTranscriptionResponse>;
  cancelTranscription(requestId: string): void;
  transcribeRecording?(
    request: NativeRecordingTranscriptionRequest,
  ): Promise<NativeSpeechTranscriptionResponse>;
}

function requireNativeModule(): NativeSpeechModule {
  const module = optionalNativeModule<NativeSpeechModule>(
    'SpeechTranscriptionModule',
  );
  if (!module) {
    // A missing build registration must surface distinctly instead of looking like unsupported hardware.
    const error = new Error(
      'The Apple speech transcription native module is unavailable.',
    ) as Error & {
      code?: string;
    };
    error.code = 'NATIVE_MODULE_UNAVAILABLE';
    throw error;
  }
  return module;
}

export const appleSpeechTranscriptionNativeBridge: NativeSpeechTranscriptionBridge =
  {
    getAvailability(language) {
      return requireNativeModule().getAvailability(language);
    },

    transcribe(request) {
      return requireNativeModule().transcribeAudio(request);
    },

    cancelTranscription(requestId) {
      requireNativeModule().cancelTranscription(requestId);
    },

    transcribeRecording(request) {
      const module = requireNativeModule();
      if (!module.transcribeRecording) {
        const error = new Error(
          'The native recording transcription method is unavailable.',
        ) as Error & { code?: string };
        error.code = 'NATIVE_MODULE_UNAVAILABLE';
        throw error;
      }
      return module.transcribeRecording(request);
    },
  };
