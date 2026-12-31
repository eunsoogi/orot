import { backupRestoreKo } from './backupRestoreKo';
import { backupStatusKo } from './backupStatusKo';

/** '설정 > 백업과 복구' screen copy (design DECISIONS.md §1-A, §3, §4). */
export const backupKo = {
  ...backupStatusKo,
  ...backupRestoreKo,
  'backup.pageTitle': '백업과 복구',
  'backup.pageDescription':
    '오롯 기록을 이 iPhone에서 암호화한 뒤 내 iCloud에 보관해요.',
  'backup.appDeletionRisk':
    '오롯을 삭제하면 이 iPhone에 저장된 기록과 녹음이 지워져요. 삭제하기 전에 마지막 오롯 백업을 확인해 주세요.',
  'backup.scope': '건강 기록, 녹음, 의료 문서, 식단 사진이 백업돼요.',
  'backup.deletedRetention':
    '이 iPhone에서 지운 기록과 사진은 백업에 남을 수 있어요. 새 백업이 완료되면 보관 기준에 따라 오래된 백업을 정리하지만 설치별 최근 백업 3개는 기간과 상관없이 남아요. 오롯에서는 개별 백업을 삭제할 수 없어요.',
  'backup.newDeviceRequirement':
    '새 iPhone에서 복원하려면 iCloud 키체인이나 복구 코드가 필요해요.',
  'backup.move.title': '새 iPhone으로 옮길 때',
  // '로컬 백업 암호화' is Apple's own label: https://support.apple.com/ko-kr/108353
  'backup.move.body':
    "Mac이나 PC에 '로컬 백업 암호화'를 켜고 만든 백업을 사용해 주세요. iCloud 기기 백업으로 옮기면 새 iPhone에서 기록이 열리지 않아요. 가져온 의료 문서와 대화에 보낸 사진의 원본은 기기 백업에 들어가지 않으니 따로 보관해 주세요. 새 iPhone에서 기록을 확인할 때까지 이전 iPhone을 지우지 마세요.",
  'backup.backingUp': '백업 중…',
  'backup.autoBackup': '자동 백업',
  'backup.autoBackupHint':
    '기록이 바뀌면 Wi-Fi에 연결됐을 때 자동으로 백업해요.',
  'backup.lastSuccess': '마지막 백업: {time}',
  'backup.statusLabel': '백업 상태',
  'backup.done.announce': '백업을 마쳤어요',
  'backup.cellular.title': '셀룰러 데이터로 백업할까요?',
  'backup.cellular.body':
    'Wi-Fi에 연결되어 있지 않아요. 약 {size}의 데이터를 사용해요.',
  'backup.cellular.bodyNoSize':
    'Wi-Fi에 연결되어 있지 않아요. 바뀐 파일만큼 셀룰러 데이터를 사용해요.',
  'backup.cellular.confirm': '백업',
  'backup.cellular.cancel': '취소',
  'backup.time.today': '오늘 {time}',
  'backup.time.yesterday': '어제 {time}',
  'backup.time.date': '{date} {time}',
  'backup.intro.title': '오롯 기록을 iCloud에 백업해요',
  'backup.intro.body':
    '기록, 상담 녹음, 가져온 의료 문서, 식단 사진을 이 iPhone에서 암호화한 뒤 내 iCloud에 저장해요. 첫 백업은 iCloud 저장 공간을 약 {size} 써요.',
  'backup.intro.bodyNoSize':
    '기록, 상담 녹음, 가져온 의료 문서, 식단 사진을 이 iPhone에서 암호화한 뒤 내 iCloud에 저장해요. 첫 백업은 녹음과 사진이 많을수록 저장 공간을 많이 써요.',
  'backup.intro.whereToTurnOff': '설정 > 백업과 복구에서 끌 수 있어요.',
  'backup.intro.ok': '확인',
  'backup.intro.settings': '백업 설정 보기',
  'backup.badge.needsAttention': '확인 필요',
  'backup.badge.a11y': '백업과 복구, 확인 필요',
  'backup.notice.stoppedTitle': '오롯 백업이 멈췄어요',
  'backup.notice.quotaExceeded':
    'iCloud 저장 공간이 부족해요. 오롯에서 확인해 주세요.',
  'backup.notice.icloudSignedOut': 'iCloud에 로그인하면 다시 백업해요.',
  'backup.notice.deviceStorage':
    'iPhone 저장 공간이 부족해요. 오롯에서 확인해 주세요.',
  'backup.notice.keyUnavailable': '오롯을 열어 백업을 다시 시도해 주세요.',
  'backup.notice.staleTitle': '오롯 백업을 확인해 주세요',
  'backup.notice.staleChanges': '며칠 동안 변경 사항을 백업하지 못했어요.',
} as const;
