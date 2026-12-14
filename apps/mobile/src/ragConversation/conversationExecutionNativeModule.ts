import { optionalNativeModule } from '../native/requireNativeModule';

type NativeExecution = {
  openOrdinaryLocalText?(correlation: string): Promise<unknown>;
  runOrdinaryLocalText?(
    correlation: string,
    token: string,
    text: string,
  ): Promise<unknown>;
  cancelOrdinaryLocalText?(correlation: string): void;
  ordinaryStockFallbackAllowed?(): Promise<boolean>;
  retireOrdinaryLocalModel?(overrideCommitted: boolean): Promise<void>;
  processIdentity?(): Promise<unknown>;
  encounterProtectedDataGeneration?(): Promise<unknown>;
  dailyReportPresentationState?(): Promise<unknown>;
  begin(requestId: string): Promise<boolean>;
  beginPreparation?(attemptId: string): Promise<boolean>;
  end(requestId: string): void;
  work?(requestId: string, active: boolean): void;
  answered?(requestId: string): void;
  reportStatus?(
    requestId: string,
    stage:
      | import('./conversationBackgroundStatus').ConversationBackgroundStage
      | 'answered',
  ): void;
  committed?(requestId: string): void;
  isActive(requestId: string): Promise<boolean>;
  isContinuedWorkCurrent?(requestId: string): Promise<boolean>;
  isPauseCurrent?(requestId: string, warning: string): Promise<boolean>;
  protectedDataAvailable(): Promise<boolean>;
  addListener(event: string): void;
  removeListeners(count: number): void;
};

export function optionalConversationExecutionModule() {
  return optionalNativeModule<NativeExecution>('ConversationExecutionModule');
}
