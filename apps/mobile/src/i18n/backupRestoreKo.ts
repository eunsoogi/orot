// Restoring an Orot iCloud backup on first run or when the stored records are
// missing (design DECISIONS.md §1-C). Copy that points to screens this
// version does not have yet (backup list, picking another time, preserved
// records, recovery code) is left out.
export const backupRestoreKo = {
  'restore.checking': 'iCloud 백업을 확인하고 있어요',
  'restore.checkingHint': '이전에 오롯을 썼다면 기록을 되찾을 수 있어요.',
  'restore.checkingSlow':
    '확인이 평소보다 오래 걸리고 있어요. 계속 기다리거나 새로 시작할 수 있어요.',
  'restore.checking.startFresh': '새로 시작',
  'restore.found.title': '오롯 백업을 찾았어요',
  'restore.found.body':
    '백업에서 기록, 상담 녹음, 가져온 의료 문서, 식단 사진을 되찾을 수 있어요.',
  'restore.found.summary': '{device}, {time}, {size}',
  'restore.found.restore': '이 백업으로 복원',
  'restore.found.startFresh': '복원하지 않고 새로 시작',
  'restore.checkFailed.title': 'iCloud 백업을 확인하지 못했어요',
  'restore.checkFailed.body':
    '네트워크 연결을 확인하고 다시 확인해 주세요. 이전에 오롯을 썼다면 먼저 확인하는 것이 좋아요.',
  'restore.checkFailed.retry': '다시 확인',
  'restore.checkFailed.startFresh': '새로 시작',
  'restore.startFresh.title': '새로 시작할까요?',
  'restore.startFresh.body':
    '기록이 없는 상태로 시작해요. iCloud 백업은 지워지지 않아요.',
  'restore.startFresh.unreachableNote':
    '지금은 백업이 있는지 확인하지 못한 상태예요.',
  'restore.startFresh.newerSchemaNote':
    '새로 시작하면 이 백업은 앱을 다시 설치해야 복원할 수 있어요.',
  'restore.startFresh.confirm': '새로 시작',
  'restore.startFresh.cancel': '취소',
  'restore.key.waiting.title': '백업을 열 키를 기다리고 있어요',
  'restore.key.waiting.body':
    '백업 키는 iCloud 키체인으로 이 iPhone에 옮겨져요. 방금 로그인했다면 몇 분 걸릴 수 있어요. 키가 도착하면 자동으로 이어서 진행해요.',
  'restore.key.waiting.keychainHint':
    '설정 > 사용자 이름 > iCloud > 암호 및 키체인이 켜져 있는지 확인해 주세요.',
  'restore.key.waiting.check': '다시 확인',
  'restore.key.waiting.startFresh': '새로 시작',
  'restore.key.waiting.stillMissing':
    '아직 키가 도착하지 않았어요. 도착하면 자동으로 이어서 진행해요.',
  'restore.cellular.title': '셀룰러 데이터로 내려받을까요?',
  'restore.cellular.body':
    'Wi-Fi에 연결되어 있지 않아요. 약 {size}의 데이터를 사용해요.',
  'restore.cellular.confirm': '내려받기',
  'restore.cellular.cancel': '취소',
  'restore.progress.title': '복원하고 있어요',
  'restore.progress.downloadPlain': '백업을 내려받고 있어요',
  'restore.progress.verify': '백업이 온전한지 확인하고 있어요',
  'restore.progress.finish': '마무리하고 있어요',
  'restore.progress.cancel': '취소',
  'restore.progress.cancelling': '취소하고 있어요',
  'restore.progress.keepOpen':
    '끝날 때까지 오롯을 열어 두세요. 중간에 멈춰도 이 iPhone의 기록은 바뀌지 않아요.',
  'restore.success.title': '복원을 마쳤어요',
  'restore.success.body': '{time} 백업의 기록을 불러왔어요.',
  'restore.success.preservedNote':
    '이 iPhone에 있던 파일은 지우지 않고 오롯 저장 공간 안에 따로 보관했어요.',
  'restore.success.conflictNote':
    '이름이 겹친 파일 {count}개는 덮어쓰지 않고 따로 옮겨 뒀어요.',
  'restore.success.skippedNote':
    '이 버전의 오롯에서 열 수 없는 파일 {count}개는 건너뛰었어요. 앱을 업데이트한 뒤 다시 복원하면 가져올 수 있어요.',
  'restore.success.consentNote':
    '외부 전송 동의와 메뉴 자동 분석은 복원하지 않았어요. 사용하려면 설정에서 다시 선택해 주세요.',
  'restore.success.start': '시작하기',
  'restore.failed.title': '복원하지 못했어요',
  'restore.failed.body':
    '이 iPhone의 기록은 바뀌지 않았어요. 잠시 뒤 다시 시도해 주세요. 오류 코드: {code}',
  'restore.failed.network':
    '네트워크 연결이 끊겨 복원을 멈췄어요. 이 iPhone의 기록은 바뀌지 않았어요.',
  'restore.failed.damaged':
    '이 백업을 온전하게 읽을 수 없어요. 이 iPhone의 기록은 바뀌지 않았어요. 내려받는 중 문제였을 수 있어요. Wi-Fi에서 다시 시도해도 안 되면, 오롯을 쓰던 iPhone에서 새로 백업한 뒤 복원해 주세요.',
  'restore.failed.deviceStorage':
    'iPhone 저장 공간이 부족해요. 설정 > 일반 > iPhone 저장 공간에서 공간을 확보한 뒤 다시 시도해 주세요.',
  'restore.failed.newerSchema':
    '이 백업은 더 새로운 버전의 오롯에서 만들었어요. App Store에서 오롯을 업데이트한 뒤 다시 열면 복원할 수 있어요. 이 iPhone의 기록은 바뀌지 않았어요.',
  'restore.failed.updateApp': 'App Store에서 업데이트',
  'restore.failed.updateLinkFailed':
    'App Store를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  'restore.failed.keyUnavailable':
    '백업을 열 키가 이 iPhone에 아직 없어요. 설정 > 사용자 이름 > iCloud > 암호 및 키체인이 켜져 있는지 확인하고 잠시 뒤 다시 시도해 주세요. 이 iPhone의 기록은 바뀌지 않았어요.',
  'restore.failed.icloudSignedOut':
    'iCloud에 로그인되어 있지 않아 백업을 내려받을 수 없어요. iPhone 설정에서 Apple 계정에 로그인한 뒤 다시 시도해 주세요. 이 iPhone의 기록은 바뀌지 않았어요.',
  'restore.failed.icloudRestricted':
    '이 iPhone에서는 iCloud를 쓸 수 없어 복원할 수 없어요. 이 iPhone의 기록은 바뀌지 않았어요.',
  'restore.failed.databasePresent':
    '이 iPhone에 이미 기록이 있어 복원하지 않았어요. 기존 기록은 그대로예요.',
  'restore.failed.stoppedPartway':
    '복원이 도중에 멈췄어요. 백업 파일 일부가 이 iPhone에 남아 있을 수 있어요. 이름이 겹쳐 따로 옮긴 기존 파일이 있다면 오롯 저장 공간에 남아 있을 수 있어요. 백업의 기록은 아직 복원되지 않았어요. ‘가장 최근 백업으로 복원’을 눌러 다시 복원해 주세요.',
  'restore.failed.noBackup': '이 iCloud 계정에 복원할 오롯 백업이 없어요.',
  'restore.failed.retry': '다시 시도',
  'restore.failed.startFresh': '새로 시작',
  'storageRecovery.appRestore.title': '오롯 iCloud 백업에서 복원',
  'storageRecovery.appRestore.body':
    '오롯이 iCloud에 보관한 가장 최근 백업으로 기록을 되찾아요. 이 iPhone에 남아 있는 파일은 덮어쓰지 않아요.',
  'storageRecovery.appRestore.action': '가장 최근 백업으로 복원',
} as const;
