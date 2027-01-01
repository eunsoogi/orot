import { conversationMaterialsKo } from './conversationMaterialsKo';
import { calendarDisplayKo } from './calendarDisplayKo';
import { overviewWidgetStatesKo } from './overviewWidgetStatesKo';
import { historyDisplayKo } from './historyDisplayKo';
import { conversationChangesKo } from './conversationChangesKo';
import { dailySynthesisKo } from './dailySynthesisKo';
import { computedTopicKo } from './computedTopicKo';
import { healthSemanticKo } from './healthSemanticKo';
import { sourceDisplayKo } from './sourceDisplayKo';
import { legacySymptomKo } from './legacySymptomKo';
import { realtimeDisplayKo } from './realtimeDisplayKo';
import { visitQuestionDisplayKo } from './visitQuestionDisplayKo';
import { summaryEvidenceKo } from './summaryEvidenceKo';
import { summaryHistoryKo } from './summaryHistoryKo';
import { recordingExportKo } from './recordingExportKo';
import { dailyGuidanceKo } from './dailyGuidanceKo';
import { savedMemoryKo } from './savedMemoryKo';
import { healthContextCopyKo } from './healthContextCopyKo';
import { evidenceSourceKo } from './evidenceSourceKo';
import { evidenceValuesKo } from './evidenceValuesKo';
import { modelSettingsKo } from './modelSettings';
import { nextVisitCopyKo } from './nextVisitCopyKo';
import { encounterReviewCopyKo } from './encounterReviewCopyKo';
import { nutritionReferenceKo } from './nutritionReferenceKo';
import { aiToolCatalogKo } from './aiToolCatalogKo';
import { deleteAllDataKo } from './deleteAllDataKo';
import { dietPhotoKo } from './dietPhotoKo';
import { dietKo } from './dietKo';
import { dietOnDeviceKo } from './dietOnDeviceKo';
import { dietNutritionKo } from './dietNutritionKo';

/** Incremental UI-copy migrations share one catalog entry point. */
export const localizedCopyKo = {
  'provider.usage.title': '사용량',
  'provider.usage.reportedTitle': '실제 API 비용',
  'provider.usage.reportedUnavailable':
    '현재 연결로 실제 API 비용을 조회할 수 없어요.',
  'provider.usage.monthlySpendLimit': '월간 지출 한도',
  'provider.usage.workspaceSpendScope':
    '기본 워크스페이스 전체 지출에 적용돼요.',
  'provider.usage.spendLimitNotChecked':
    '아직 월간 지출 한도를 확인하지 않았어요.',
  'provider.usage.spendLimitChecking': '월간 지출 한도 확인 중',
  'provider.usage.spendLimitUnavailable':
    '현재 연결로 월간 지출 한도를 조회할 수 없어요.',
  'provider.usage.spendLimitUnknown':
    '제공자가 월간 지출 한도를 알려 주지 않았어요.',
  'provider.usage.spendLimitNone':
    '워크스페이스에 별도 월간 지출 한도가 설정되지 않았어요.',
  'provider.usage.spendLimitFailed': '월간 지출 한도를 불러오지 못했어요.',
  'provider.usage.reportedDefault':
    '기본 워크스페이스의 Messages API 비용이에요.',
  'provider.usage.reportedPeriod': '{start} ~ {end}',
  'provider.usage.reportedObserved': '{time}에 확인',
  'provider.usage.reportedFreshness': '제공자 집계 갱신: {time}',
  'provider.usage.reportedPartial': '아직 집계되지 않은 시간이 있어요.',
  'provider.usage.reportedCost': '크레딧 적용 전 비용 {value}',
  'provider.usage.reportedCostNotChecked':
    '아직 실제 비용을 확인하지 않았어요.',
  'provider.usage.reportedCostAwaitingPeriod':
    '이번 달 비용은 아직 집계되지 않았어요. {time} 이후에 다시 확인해 주세요.',
  'provider.usage.reportedCostChecking': '실제 비용을 확인하고 있어요.',
  'provider.usage.reportedCostRefused':
    '제공자가 비용 조회를 허용하지 않았어요.',
  'provider.usage.reportedCostNoData':
    '{start} ~ {end} 기간에는 제공자가 알려 준 비용이 없어요.',
  'provider.usage.reportedCostFailed': '실제 비용을 불러오지 못했어요.',
  'provider.usage.reportedCostEarlier': '위 비용은 이전에 확인한 값이에요.',
  'provider.usage.reportedCheck': '실제 비용 확인',
  'provider.usage.reportedCheckAgain': '실제 비용 다시 확인',
  'provider.usage.fiveHour': '5시간 한도',
  'provider.usage.weekly': '주간 한도',
  'provider.usage.billing': '크레딧 사용량',
  'provider.usage.loading': '사용량 확인 중',
  'provider.usage.unavailable': '앱에서 사용량을 확인할 수 없어요.',
  'provider.usage.failed': '사용량을 불러오지 못했어요.',
  'provider.usage.percent': '{value}% 남음',
  'provider.usage.reset': '{time}에 초기화',
  'provider.usage.credits': '{value} 크레딧',
  'provider.usage.amountOf': '{used} / {maximum}',
  'provider.usage.open': '제공자에서 사용량 확인',
  'provider.usage.openCredits': '제공자에서 크레딧 확인',
  'provider.usage.openPromotionalCredits': '{brand} 프로모션 크레딧 확인',
  'provider.usage.openProviderBilling': '{brand} 결제 확인',
  'provider.usage.openHint': '제공자의 공식 페이지를 브라우저에서 열어요.',
  'app.startup.migratingDatabase': '저장된 데이터를 업데이트하고 있어요.',
  ...nutritionReferenceKo,
  ...aiToolCatalogKo,
  ...deleteAllDataKo,
  ...dietNutritionKo,
  ...calendarDisplayKo,
  ...historyDisplayKo,
  ...conversationChangesKo,
  ...dailySynthesisKo,
  ...computedTopicKo,
  ...healthSemanticKo,
  ...sourceDisplayKo,
  ...legacySymptomKo,
  ...realtimeDisplayKo,
  ...visitQuestionDisplayKo,
  ...summaryEvidenceKo,
  ...summaryHistoryKo,
  ...recordingExportKo,
  ...dailyGuidanceKo,
  ...savedMemoryKo,
  ...conversationMaterialsKo,
  ...healthContextCopyKo,
  ...evidenceSourceKo,
  ...evidenceValuesKo,
  ...modelSettingsKo,
  ...nextVisitCopyKo,
  ...encounterReviewCopyKo,
  'settings.processWitness.read': '이 실행의 진단 상태 확인',
  'settings.processWitness.reading': '진단 상태 확인 중',
  'settings.processWitness.unavailable': '진단 상태를 확인할 수 없어요.',
  'settings.processWitness.launchConfirmed': '앱 시작 확인',
  'settings.processWitness.launchMissing': '앱 시작 확인 안 됨',
  'settings.processWitness.bridgeConfirmed': 'JS 연결 확인',
  'settings.processWitness.bridgeMissing': 'JS 연결 확인 안 됨',
  ...dietPhotoKo,
  ...dietKo,
  ...dietOnDeviceKo,
  ...overviewWidgetStatesKo,
} as const;
