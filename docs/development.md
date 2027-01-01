# 개발 안내

Orot은 `apps/mobile`의 iOS 앱과 루트 pnpm workspace로 구성되어 있습니다. 이후 공유 패키지는 `packages/*` 아래에 둡니다.

화면을 구현할 때는 [디자인 시스템](../DESIGN.md)을 참고하세요.

새 코드를 쓰기 전에는 [코드 재사용과 공통 모듈](code-reuse.md)에서 공통 코드의 위치와 확인 절차를 보세요.

## 개발 환경

| 도구                                                | 버전                                               |
| --------------------------------------------------- | -------------------------------------------------- |
| macOS                                               | 버전은 진단 및 캐시 식별에 기록하며 고정하지 않음  |
| Node.js                                             | 22.23.2 (`.nvmrc`; React Native는 22.13 이상 필요) |
| pnpm                                                | 12.3.4                                             |
| React Native / React                                | 0.87.1 / 19.2.3                                    |
| Jest / React Native Testing Library / test-renderer | 29.7.0 / 14.0.1 / 1.2.0                            |
| Xcode                                               | 27.2                                               |
| Ruby / CocoaPods                                    | 4.0.7 / 1.17.0 (Homebrew)                          |

앱의 최소 지원 버전은 iOS 17.0입니다. Xcode 프로젝트와 Podfile은 이 기준을 공유하며, 더 높은 버전이 필요한 테스트 대상은 별도로 유지합니다.

Simulator에서 앱이나 native 테스트를 실제로 실행할 때 필요한 iOS Simulator 런타임을 Xcode에서 설치하세요. compile-only build는 Simulator 부팅을 요구하지 않습니다. CocoaPods가 없다면 `brew install cocoapods`로 설치합니다.

`xcode-select -p`가 Command Line Tools 경로를 가리키면 Xcode 개발자 디렉터리를 지정해 의존성을 설치하고 iOS 명령을 실행하세요.

```sh
export DEVELOPER_DIR=/Applications/Xcode_27.2.app/Contents/Developer
```

## 설치 및 검사

저장소 루트에서 의존성을 설치하고 필요한 검사를 실행합니다.

```sh
pnpm install --frozen-lockfile
pnpm quality:setup
pnpm quality:inventory
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test:unit
```

`pnpm format:write`는 검사 대상 파일을 정리합니다. 코드 표면과 제외 근거는 [코드 품질 검사 안내](code-quality.md)에 있습니다.

macOS에서 배송 Swift 소스의 복약 용량 커서와 주입된 native tool lifecycle 단위 회귀를 실행합니다. CI에서는 별도 최상위 workflow가 아니라 `Unit Test`의 `Swift host regressions` macOS job으로 실행하며, Linux 선별 단계에서 입력 변경이 확인되면 단위·컴포넌트 검사와 병렬 실행합니다. PR은 기준 브랜치와의 공통 조상부터, main 푸시는 푸시 전후를 비교합니다. `Unit Test`의 매일 실행은 변경과 관계없이 항상 이 검사를 포함합니다. 수동 Full `E2E Test`와 `Release`는 재사용 워크플로 `.github/workflows/ios-swift-host-regressions.yml`로 같은 전수 검사를 실행합니다. 선별 로그의 `Swift host regressions`에 실행 여부와 이유가 남습니다. iOS 소스(테스트 타깃 포함), `scripts/tests/`, `scripts/ci/`, `.github/actions/`, workflow 전체가 입력이며, iOS compile과 같은 [mac-check-exclusions.mjs](../scripts/ci/mac-check-exclusions.mjs)의 도구만 제외합니다. 입력 목록이나 비교가 불확실하면 실행하며 수동 실행도 항상 전수 검사합니다. 신뢰된 `main` 실행에서 `Swift host regressions`가 실패하면 이후 `Unit Test` 선별은 `missed-failure-recovery` 이유로 자동으로 전수 검사를 복귀하며, 더 최근 신뢰된 `main` 실행이 해당 커밋 또는 후손 커밋에서 통과할 때까지 유지합니다(기록을 모두 확인하지 못하면 `recovery-check-unavailable`과 원인을 남기고 실행). 추가로 누락이 의심되면 저장소 변수 `OROT_FORCE_SWIFT_HOST`를 `true`로 설정해 이후 실행부터 전수 검사로 복귀합니다. 파일 보호 지원 여부 출력은 환경 진단이며 보호 검증 성공을 뜻하지 않습니다.

```sh
scripts/tests/native-swift-regressions-host.sh
```

`scripts/tests/*-host.sh` 검사는 모두 `scripts/tests/standalone-host-checks.sh`를 통해 이 스크립트가 실행해야 하므로 새 검사는 이 목록에 추가합니다. 추가하지 않은 `*-host.sh`는 실행되지 않으며, 이를 자동으로 잡아 주는 검사는 없습니다. Keychain과 SQLCipher 검사는 설치된 패치 패키지를 컴파일하므로 먼저 `pnpm install --frozen-lockfile`을 실행하고, 로컬에서는 Homebrew의 `openssl@3`과 `pkgconf`가 필요합니다.

이 검사는 실제 Foundation Models SDK, HealthKit 또는 iOS 브리지 동작을 대신 검증하지 않습니다. 해당 경계는 iOS 테스트에 유지합니다.

### 건강 기록 도구 호출 시간 측정

건강 기록 도구(`appDataReads.health`) 1회 호출의 단계별 시간과 횟수를 호스트에서 측정합니다. 30일, 365일, 1,095일 합성 기록을 만들고 크기마다 5회 측정한 중앙값 표를 출력합니다.

```sh
pnpm --filter @orot/mobile run bench:health-tool
```

- 실제 앱 구성(`createLocalEvidenceData`, `bindHealthContextTool`, 증거 등록)과 실제 SQL로 기본 입력 호출을 실행하므로, 도구·reader·SQL이 바뀌면 측정 코드를 고치지 않아도 수치가 바뀝니다.
- 합성 데이터만 사용합니다. 데이터베이스는 저장소의 무시된 테스트 임시 영역 `.cache/test-tmp/`에 만들고 측정이 끝나면 지웁니다.
- `OROT_HEALTH_TOOL_BENCH_DAYS=30,365`, `OROT_HEALTH_TOOL_BENCH_RUNS=7`(최소 5), `OROT_HEALTH_TOOL_BENCH_JSON=<파일>`로 크기, 반복 수, 원본 결과 저장을 바꿉니다.
- 시간은 CI 기준이 아닙니다. CI는 30일 크기의 호출당 횟수만 `healthToolLatencyCounts.test.ts`에서 확인합니다. 결과는 호스트 수치이며 기기 시간을 뜻하지 않습니다.

### Apple Intelligence 대화 턴 측정

실제 Apple 시스템 모델로 대화 한 턴의 모델 요청 수, 토큰, 시간을 Mac 호스트에서 측정합니다. macOS 27과 Xcode 27, 사용 가능한 Apple Intelligence가 필요합니다.

```sh
pnpm --filter @orot/mobile run bench:apple-turns
```

- 앱의 대화 서비스(`createAiFeatureServices().sendRagMessage`)가 만든 요청을 배송 `nativeBridge.ts`와 `serializeAppleRequest`로 직렬화하고, 배송 Swift 브리지 소스(`AppleFoundationModelsSession.swift`, `AppleNativeToolSession.swift` 등)를 수정 없이 컴파일한 호스트 프로세스가 실행합니다. 호스트는 SDK 세션만 측정용 대리 객체로 감싸 시간, `usage`, 입력 네 부분(instructions, prompt, tools, schema)의 native token 수를 기록합니다. 한 번에 응답하는 요청도 첫 토큰 시간을 읽기 위해 SDK 스트림으로 실행합니다.
- 고정 시나리오: 조회 없는 일반 턴, 건강 기록 조회 1회, 근거 없이 먼저 답할 수 있는 턴, 한 대화의 2번째와 6번째 후속 턴. 모든 턴에서 템플릿 선택과 첫 답변을 함께 받는 요청, 첫 답변 검토, 본 답변 요청을 단계별로 나눠 보고합니다. 시나리오에는 사용자 입력과 이전 대화만 둘 수 있고, 앱 직렬화기를 거치지 않은 요청은 호스트로 보내지 않습니다(`appleConversationTurnsHarness.test.ts`).
- `live-1`부터 `live-6`은 한 대화를 순서대로 이어 갑니다. 각 턴은 모델이 앞 턴에서 실제로 답한 내용을 저장한 뒤 시작하며, 4번째 턴은 건강 기록을 조회합니다. 세션 재사용을 비교할 때는 `OROT_APPLE_TURN_SCENARIOS=live-1,live-2,live-3,live-4,live-5,live-6`으로 여섯 턴을 함께 실행합니다. 토큰을 세면 시스템이 유지하던 모델 상태가 사라지므로, 입력 토큰은 모든 턴이 끝난 뒤에 셉니다. 각 턴에는 앱이 최종 검사를 거쳐 받아들인 답의 종류(`validatedAnswerKind`)도 적습니다. 토큰 수 확인이 어긋나면 잰 시간과 `usage`를 보고서에 먼저 쓴 뒤 실패로 끝납니다.
- 온디바이스 대화는 `AppleKeptConversation.swift`가 세션 하나를 유지합니다. 세션은 지시문, 도구, 응답 형식을 한 번 읽고, 요청마다 저장된 문답과 새 입력만 더 받습니다. 저장된 대화와 세션이 같은지는 `keptConversation.ts`가 판단하며, 다르면 저장된 문답으로 새 세션을 만듭니다. SDK는 도구 호출로 끝난 응답의 재사용 토큰을 0으로 보고하므로, 유지하는 세션은 조회도 응답 형식의 하나로 받습니다. `usage.cached`를 해석할 때 이 차이를 고려합니다.
- 합성 데이터만 사용합니다. 30일 합성 건강 기록을 `.cache/test-tmp/`에 만들고 끝나면 지웁니다. 앱 시계는 합성 기록 끝 시각에서 시작합니다. 기억·문서·개인 검색은 기존 빈 fixture를 씁니다. 실기기와 Simulator는 쓰지 않습니다.
- 시나리오를 라운드마다 번갈아 실행하고(기본 3라운드, `OROT_APPLE_TURN_ROUNDS`), 중앙값과 측정 중 load average, CPU를 많이 쓰는 다른 프로세스 이름을 함께 적습니다. 한 번의 건강 기록 조회를 비교할 때는 `OROT_APPLE_TURN_SCENARIOS=health-lookup`을 지정하고 실제 도구 호출 경로와 결과도 대조합니다.
- 보고서 `apple-conversation-turns.json`과 `.md` 표는 기본적으로 `.cache/apple-conversation-turns/reports/` 아래 실행별 폴더에 저장합니다. `OROT_APPLE_TURN_OUT`으로 출력 폴더를 지정할 수 있습니다. 측정 원자료는 저장소에 커밋하지 않습니다.
- 후속 턴은 측정 시작 전에 같은 합성 대화의 앞선 1회 또는 5회 문답을 별도 세션에 저장합니다. 앱이 저장된 대화를 읽고 입력 분량을 정할 때 호출한 `countTokens` 횟수와 실패 수는 `nativeCounting.packing`에 기록합니다. 앞서 센 문답은 앱이 캐시하므로 다음 라운드의 호출 수는 0일 수 있습니다.
- 턴 시간 측정이 끝나면 원래 요청을 `appleContextTokenCounter`로 다시 세어 SDK가 받은 각 부분의 토큰 수와 대조합니다. 두 계수 작업 모두 모델 요청 수와 `usage` 합계에서 제외합니다.
- JSON의 `requests[].generations[]`에는 SDK 호출 순서(`index`)와 측정용 세션 식별자(`sessionId`)가 있습니다. 세션을 재사용할 때도 호출마다 시작 직전과 종료 시점의 누적 사용량 차이만 기록합니다. 조회와 후속 답변의 세션이 같은지, 사이에 다른 호출이 있었는지 두 값으로 확인합니다.
- 표의 Tools 열은 해당 요청에 등록된 도구만 셉니다. 전체 도구 목록을 재려면 모든 정의를 포함한 합성 요청을 `appleRequestPieces`에 전달하고, 반환된 `kind: 'tools'` 항목 하나를 배열로 묶어 호스트의 `countTokens`에 전달합니다. 정의 일부를 빼거나 도구별 토큰 수를 더하지 않습니다.
- 종료 코드: 0 보고서 작성, 3 시스템 모델 사용 불가, 1 그 밖의 실패. 필수 CI에는 포함하지 않습니다. 결과는 호스트 수치이며 기기 시간을 뜻하지 않습니다.

## 로컬 디스크와 작업 사본 공유

한 Mac에서 여러 작업을 동시에 진행할 때는 작업마다 Git 객체, pnpm 저장소, native 빌드 결과를 새로 만들지 않습니다. 작업 수에 비례해 같은 내용이 복제되어 디스크가 고갈되기 때문입니다. 이 절은 로컬 개발 호스트에만 적용하며 hosted CI 설정과 필수 검사는 바꾸지 않습니다.

### 시작 전 확인

- 설치, native 빌드, 전체 검사를 시작하기 전에 `df -h "$HOME"`로 여유 공간을 확인합니다. 여유 공간이 20GiB보다 적으면 새 설치나 native 빌드를 시작하지 말고, 조율자에게 정리 대상 목록을 넘겨 승인을 받습니다.
- 정리는 소유자가 확인된 항목만 대상으로 합니다. 다른 작업이 쓰고 있거나 소유자가 불명확한 저장소, 캐시, Simulator, 증거는 지우지 않습니다.

### Git 작업 사본

- 작업 사본은 기존 저장소에서 `git -C <원본 저장소> worktree add <대상 경로> <브랜치>`로 만듭니다. 원본 저장소에 쓸 수 없는 환경에서만 `git clone --reference <원본 저장소> --single-branch --no-tags --branch <브랜치> <원격 URL> <대상 경로>`로 객체를 빌려 씁니다. 전체 clone이나 `.git` 디렉터리 복사는 하지 않습니다.
- `--reference`나 `--shared`로 만든 참조 사본은 `<대상 경로>/.git/objects/info/alternates`를 통해 원본 저장소의 객체에 의존합니다. [git-clone 문서](https://git-scm.com/docs/git-clone)의 경고대로 원본에서 객체가 제거되면 참조 사본이 손상되며, 이는 수동 `git prune`뿐 아니라 `git gc --auto`나 `git maintenance` 같은 자동 정리로도 일어날 수 있습니다([git-gc 문서](https://git-scm.com/docs/git-gc)).
- 참조 사본이 하나라도 남아 있는 동안 원본 저장소에서는 참조 사본이 사용하는 커밋을 가리키는 ref를 삭제하지 않고, `git gc`, `git prune`, `git repack -d`, `git maintenance run`을 실행하지 않습니다. 참조 사본의 경로와 소유 작업은 정리 인계 기록에 남깁니다.
- 원본 저장소의 자동 정리(`gc.auto`, `maintenance.auto`, 예약 maintenance)를 멈추거나 되돌리는 작업과 참조 사본의 의존을 해소하는 작업(alternates 제거)은 저장소 손상 위험이 있는 운영 절차입니다. 이 문서에 명령 단위 절차를 두지 않으며, 별도 이슈에서 검토된 스크립트로만 경로별 개별 승인을 받은 뒤 실행합니다. 그 스크립트와 승인 검토는 다음 항목을 모두 다뤄야 합니다.
  - 격리: 상속된 Git 경로 변수(`GIT_DIR`, `GIT_COMMON_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` 등)와 셸 초기화 파일의 영향을 받지 않는 비대화형 환경에서 시작하고, 시작 직후 그 변수들이 비어 있음을 확인합니다. 잠금 파일과 실행 중인 maintenance 확인을 포함한 모든 조회와 변경을 그 환경 안에서 합니다.
  - 절대 경로: 대상 저장소의 Git 디렉터리와 공통 디렉터리를 절대 경로로 확인해 기록하고, 이후에는 기록한 경로만 씁니다. `--git-path` 같은 상대 결과는 기록한 절대 경로 기준으로 정규화합니다.
  - 공유 worktree 전체: 같은 객체 저장소를 공유하는 모든 연결 worktree의 자동 정리 적용값과 범위(local, worktree, global), 각 경로의 예약 maintenance 등록 상태를 확인하고, 변경과 원복을 모두에 대해 합니다.
  - 원래 상태 기록과 원복: 바꾸기 전 값, 범위, 미설정 상태, 예약 상태를 기록하고, 끝난 뒤 그 상태로 되돌린 다음 다시 읽어 확인합니다. `git maintenance register` 같은 명령의 부수 설정 변경도 확인합니다([git-maintenance 문서](https://git-scm.com/docs/git-maintenance)).
  - 실패 시 복원: 지우기 전에 백업을 남기고, 연결성 검증(종료 코드 기준)이 실패하면 백업으로 되돌린 뒤 원본 저장소 정리를 보류하고 보고합니다.
- 모든 참조 사본의 의존 해소가 확인되거나 참조 사본이 정리 안전 기준에 따라 정리되기 전까지 원본 저장소의 ref 정리, gc, maintenance는 보류합니다.
- 도달할 수 없는 객체는 기본적으로 cruft pack에 2주 동안 남습니다([git-gc 문서](https://git-scm.com/docs/git-gc)). 작업 스냅숏이나 보관용 ref도 객체를 계속 붙잡으므로, 작업이 끝나면 필요 없는 ref 목록을 정리 인계에 포함합니다.

### pnpm 저장소와 `node_modules`

- 한 볼륨에는 content-addressable 저장소 하나만 둡니다. 작업 사본마다 `.pnpm-store`나 별도 store를 만들지 않고, 모든 작업 사본이 같은 위치를 `--store-dir`로 사용합니다. 작업 폴더 밖에 쓸 수 없는 환경에서는 모든 작업이 쓸 수 있는 공유 위치에 store 하나를 정해 함께 씁니다.
- store는 작업 사본과 같은 볼륨에 둡니다. 다른 볼륨에 있으면 pnpm은 링크 대신 복사합니다([store 설정](https://pnpm.io/settings/store#storedir)). `packageImportMethod`는 기본값 `auto`를 유지합니다. macOS의 `auto`는 clone, hardlink, copy 순서로 시도하므로 APFS에서는 파일 내용을 store와 공유합니다([node-modules 설정](https://pnpm.io/settings/node-modules#packageimportmethod)).
- 같은 store에서 여러 설치를 병렬로 실행할 수 있습니다. store는 서로 신뢰하는 작업 사이에서만 공유합니다([store 설정](https://pnpm.io/settings/store)).
- 이미 설치된 `node_modules`는 다음 읽기 전용 확인을 모두 통과한 경우에만 재사용합니다. 확인 중에는 Git 인덱스를 갱신하는 `git status`나 `git diff`를 쓰지 않습니다. 설치할 때 `node --version`, `pnpm --version`, 아래 입력 목록의 해시, `node_modules/.modules.yaml`과 `node_modules/.pnpm/lock.yaml`의 `shasum -a 256` 값을 인계 기록에 남겨 비교 기준으로 씁니다.
  1. 의존성 입력: `node_modules`를 제외한 모든 `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `.nvmrc`, `vendor/patches/` 아래 파일의 목록과 `shasum -a 256` 값이 기록과 같습니다. 목록은 `find . -path '*/node_modules' -prune -o -name package.json -print`처럼 파일 시스템에서 직접 만들어, 커밋하지 않은 변경, 새 파일, Git이 무시하는 파일까지 포함합니다.
  2. 설치·도구 설정: `node --version`과 `pnpm --version`이 기록과 같고 각각 `.nvmrc`, 루트 `package.json`의 `packageManager`와 일치합니다. `node_modules/.modules.yaml`의 `packageManager`, `nodeLinker`, `storeDir`가 현재 pnpm 버전, `pnpm-workspace.yaml`의 `nodeLinker`, 공유 store와 같고 `pendingBuilds`가 비어 있습니다.
  3. 설치 상태: `node_modules/.modules.yaml`과 `node_modules/.pnpm/lock.yaml`의 해시가 기록과 같습니다. 두 파일은 pnpm이 실제로 설치한 상태를 기록하므로, 기록 이후 다른 설치가 링크를 바꿨는지 확인할 수 있습니다.
  4. 필수 경로와 링크: 실제 설치가 만든 필수 경로만 요구합니다. `pnpm-lock.yaml`의 `importers` 가운데 `dependencies`, `devDependencies`, `optionalDependencies`가 하나라도 있는 workspace는 그 아래 `node_modules`가 있어야 하고, 그 이름마다 `<workspace 경로>/node_modules/<이름>`이 실제 대상을 가리켜야 합니다(`[ -e <경로> ]`가 성공). 의존성이 없는 importer에는 `node_modules`를 요구하지 않습니다.
  5. 끊어진 링크: 루트와 4단계에서 확인한 각 `node_modules` 아래에 대상이 없는 심볼릭 링크가 없습니다. 예를 들어 `find <각 node_modules 경로> -type l -exec sh -c 'for l; do [ -e "$l" ] || echo "$l"; done' sh {} +`의 출력이 비어 있어야 합니다. 링크를 따라가지 않으므로 순환 링크에 걸리지 않습니다.
  - 위 확인은 `set -euo pipefail`을 켠 셸에서 실행합니다. `find`, `shasum`, 파이프의 모든 명령이 종료 코드 0으로 끝나야 통과이며, 경로가 없거나 접근 오류가 나면 출력이 비어 있어도 실패로 봅니다.
- 하나라도 다르거나 기록이 없으면 재사용하지 않습니다. 설치는 `node_modules`를 바꾸는 별도 단계입니다. 다른 작업이 그 트리를 쓰지 않는지 확인하고 조율자 승인을 받은 뒤 `pnpm install --frozen-lockfile --prefer-offline --store-dir <공유 store>`로 실행합니다. `pnpm install --offline`도 읽기 전용 검사가 아니며 `node_modules`를 바꿀 수 있습니다([pnpm install](https://pnpm.io/cli/install)).

### Native 빌드와 Simulator

- DerivedData와 Pods는 해당 작업 사본 안에서만 만듭니다. 같은 SHA에 구성, SDK, 서명 설정, 대상이 모두 같은 유효한 제품이 이미 있으면 다시 빌드하지 않고 재사용합니다. 같은 SHA라도 SDK, 서명, 대상, 구성이 다르거나 제품이 없거나 입력 변경, 이전 실패, 검증 실패로 무효화되었으면 다시 빌드합니다. 재사용과 무효화 조건은 [테스트 정책](../TEST.md)을 따릅니다. SHA마다 새 DerivedData를 만들지 않고, 같은 목적의 빌드는 하나의 소유 경로를 계속 사용합니다.
- 작업이 끝나면 작업이 만든 Simulator를 [테스트 정책](../TEST.md)대로 종료하고 삭제합니다. 부팅된 채로 남은 기기는 수 GiB를 계속 차지합니다.

### 로컬 검사 부하

- 로컬에서는 변경 범위에 맞는 검사만 실행하고, 전체 Jest와 전체 typecheck 같은 CI 전체 검사는 GitHub Actions 결과를 사용합니다. 같은 SHA의 통과한 전체 검사를 로컬에서 다시 실행하지 않습니다.
- 무거운 검사와 native 빌드는 호스트에서 한 번에 하나씩 실행합니다. 조율자가 호스트 부하를 보고 동시 실행 수를 정합니다.

### 보존과 정리 인계

- 로그, QA 증거, 빌드 산출물은 작업 폴더나 지정된 공유 증거 폴더에만 둡니다. 공유 임시 디렉터리에 작업 사본이나 빌드 결과를 만들지 않습니다.
- PR이 병합되거나 닫히면 결론에 필요한 요약과 작은 증거만 이슈나 PR에 남기고, 원본 로그와 빌드 산출물은 정리 대상으로 넘깁니다. 실패나 미해결 문제의 증거는 해당 이슈가 닫힐 때까지 보존합니다.
- 공유 증거 폴더의 자료는 관련 이슈가 닫히고 14일이 지나면 정리 대상이 됩니다.
- 작업을 마칠 때는 정리 담당자에게 경로, `du -sh` 크기, 소유 작업, 실행 중인 프로세스 여부, 보존할 자료, 작업이 만든 Simulator UDID와 Git ref를 목록으로 넘깁니다. 실제 삭제는 정리 담당자가 소유권과 활성 여부를 다시 확인한 뒤 수행합니다.

### 정리 안전 기준

- 작업 폴더의 소유 에이전트가 에이전트 목록에 없거나 상태가 ready라는 것만으로 고아로 판단하지 않습니다. 진행 중인 작업도 대기 중에는 ready로 보이고, 목록은 정리 시점의 활성 여부를 보장하지 않습니다.
- 정리 전에 경로마다 다음을 모두 확인하고 기록합니다.
  - 담당 이슈와 PR, 소유 에이전트
  - 진행 중인 작업과 실행 중인 프로세스
  - 커밋하지 않았거나 푸시하지 않은 변경
  - 다른 작업 사본이 이 저장소의 객체를 참조하는지(`objects/info/alternates`, `--reference`, `git worktree list`)
  - 진행 중이거나 재시도 중인 배포와 설치
- 보존할 자료를 인계받아 보존 위치에서 확인한 뒤, 경로별로 별도 승인을 받은 경우에만 정리합니다. 여러 경로를 한 번에 승인한 것으로 보지 않습니다.
- 소유나 활성 여부가 하나라도 불명확하면 정리하지 않고 보류한 뒤 조율자에게 보고합니다.

## Source line policy

Check the changes from this branch's merge base with the latest `main`. The same command with `--all` audits every tracked file and every non-ignored untracked file.

```sh
git fetch origin
node scripts/ci/check-loc.mjs --base "$(git merge-base origin/main HEAD)"
node scripts/ci/check-loc.mjs --all
```

The repository policy is in [`scripts/ci/loc-policy.json`](../scripts/ci/loc-policy.json). It counts physical lines, including comments and blank lines: 250 passes and 251 fails. It includes maintained application and package source, tests, scripts, and executable configuration. Documentation, lockfiles, generated/vendor/build output, binary assets, and serialized Xcode project metadata have explicit exclusion reasons. Unknown changed file types and missing Git history fail the check.

GitHub Actions runs this canonical check as the direct `Source LOC policy` job in the `Code Quality` workflow. Repository protection requires 16 direct job checks across Code Quality, Unit Test, and Policy Check. The `Validate / <target>` checks of the manual E2E workflow are not required PR checks. Repository protection reads each job check directly rather than a workflow summary; check-name changes require an authenticated comparison with the configured protection rules.

## 로컬 Simulator 정책

Simulator 필요성, 테스트 선택, 증거 재사용, 자원 배정과 소유권, 보존 및 정리 규칙은 root [TEST.md](../TEST.md)를 따르세요. 이 문서는 그 정책을 실행하는 환경 준비, 빌드, 테스트, shutdown, deletion 명령을 정의합니다.

시스템 화면 모드 추종과 재실행을 검증하려면 기존 Core 테스트 제품과 새 Core Simulator를 사용하세요. 전용 runner는 XCTest가 화면 모드 선택을 확인한 뒤 Apple의 [`simctl ui appearance`](https://developer.apple.com/documentation/xcode-release-notes/xcode-11_4-release-notes)로 소유 UUID의 외형을 바꾸고 즉시 시스템 값을 다시 읽습니다. XCTest는 앱이 전면에 있는 동안 실제 UIKit 창과 React Native 외형을 함께 확인하고 창 override가 없는지 검사합니다. 재실행 뒤에도 같은 창 상태와 저장된 시스템 선택을 확인합니다. runner가 종료하면 원래 외형을 확인한 뒤 소유 Simulator를 정리하세요.

```bash
node scripts/ci/ios-test-simulator.mjs prepare core build/ios-system-appearance-owner.json
node scripts/ci/run-ios-system-appearance-test.mjs "$XCTESTRUN" build/ios-system-appearance-owner.json build/ios-system-appearance.xcresult
node scripts/ci/ios-test-simulator.mjs cleanup core build/ios-system-appearance-owner.json
```

## iOS 빌드

Keychain entitlement를 사용하는 Simulator 검증은 저장소의 서명 기본값을 유지해야 합니다. `pnpm ios:build`와 [`scripts/ci/build-ios-simulator-app.sh`](../scripts/ci/build-ios-simulator-app.sh)는 `CODE_SIGNING_ALLOWED=NO`를 전달하므로 이 검증에는 사용하지 않습니다. CocoaPods를 준비하고, 기본값 검증을 마친 뒤 서명 설정을 따로 덮어쓰지 않고 빌드하세요.

```sh
pnpm --filter @orot/mobile ios:pods
node scripts/ci/verify-simulator-keychain-defaults.mjs
xcodebuild \
  -workspace apps/mobile/ios/OrotMobile.xcworkspace \
  -scheme OrotMobile \
  -configuration Debug \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath apps/mobile/ios/build
```

[`Simulator Keychain 기본값 검증기`](../scripts/ci/verify-simulator-keychain-defaults.mjs)는 Debug와 Release에서 `CODE_SIGNING_ALLOWED=YES`, `OROTSIM000`, Simulator Keychain 그룹과 entitlements가 적용되는지 확인하고, iPhoneOS 서명팀 설정은 사용자가 제어하도록 남아 있는지 확인합니다. Simulator 제품은 ad-hoc 서명되며 Simulator 전용 entitlements를 사용합니다. 실기기 빌드에는 별도의 실제 개발자 팀과 프로비저닝 설정이 필요하며, Simulator 설정은 실기기나 배포에 사용하지 않습니다. 검증기는 빌드 설정과 entitlement 파일을 확인하지만 모든 Keychain 오류의 원인을 판별하지는 않습니다.

## iOS 통합 및 UI 검증

`OrotTests` scheme은 앱에서 실행되는 `OrotIntegrationTests`와 실제 화면을 조작하는 `OrotUITests`를 빌드합니다. 테스트 제품은 SDK 27, arm64와 테스트 전용 entry·컴파일 조건를 사용합니다. 기본 제품 빌드에는 테스트 명령 broker가 포함되지 않습니다. 프로필별 조건은 `scripts/ci/ios-test-config.mjs`, 실행할 정확한 test identifier는 `scripts/ci/ios-test-inventory.mjs`가 정의합니다. 새 iOS 테스트는 이 파일이 가져오는 프로필별 실행 목록(예: `scripts/ci/ios-core-test-inventory.mjs`)에 추가합니다. 추가하지 않은 테스트는 실행되지 않으며, 이를 자동으로 잡아 주는 검사는 없습니다.

### Production 기록 대화 검증

이 검사는 별도로 선택하는 `ProductionRagConversationUITests/testProductionConversation` 한 사례입니다. 일반 core와 Duo 실행 목록에는 포함하지 않습니다. 먼저 테스트 제품을 별도 DerivedData에 `node scripts/ci/build-ios-tests.mjs core <test-derived-data>`로 빌드하고, 운영 Release 앱은 별도 위치에서 빌드해 사용자가 소유한 Simulator에 설치합니다. 테스트 제품의 `Orot.app`은 운영 앱과 같은 식별자를 가질 수 있으므로 설치하지 마세요.

운영 제품 소유자는 같은 빌드의 깨끗한 source SHA, 실행한 Xcode 인자, `ENTRY_FILE`, 성공한 빌드 로그, `OrotMobile` 대상의 Release build settings JSON과 각 파일의 SHA-256, 운영 바이너리와 `main.jsbundle`의 SHA-256을 보존합니다. 격리된 빌드가 실행 중일 때 로그의 `Orot.SwiftFileList` 원본 경로와 내용을 캡처하고, 해당 컴파일 기록 전후의 해시와 캡처 구간 시각을 보존합니다. 파일 목록은 절대 Swift 소스 경로만 포함해야 하며 중첩 response나 옵션은 허용하지 않습니다. 사후에 발견한 파일을 그 빌드에서 캡처했다고 간주하지 않습니다. 전후 해시 일치와 생산자가 소유한 빌드 구간은 컴파일러가 읽은 정확한 순간의 원자적 증명이나 완전한 빌드 격리 증명이 아닙니다.

receipt JSON은 `sourceSha`, `sourceClean`, `binarySha`, `jsBundleSha`, `logSha`, `settingsSha`, `argv`, `entryFile`, `swiftResponsePath`, `swiftResponseSha`, `swiftResponseBeforeSha`, `swiftResponseAfterSha`, `captureStartedAt`, `captureEndedAt`, `responseCapturedDuringBuild`를 포함합니다. `responseCapturedDuringBuild`는 생산자가 보존한 빌드 실행 중 캡처 구간과 전후 해시를 가리키며, 컴파일러가 읽은 순간을 직접 관측했다는 뜻이 아닙니다. 시각은 UTC ISO 8601 밀리초 형식으로 기록합니다. `argv`에는 실행한 인자를 그대로 기록합니다. Xcode가 인자 없는 기본 동작으로 `build`를 선택했다면 별도 `build` 토큰을 추가하지 않습니다. `entryFile`은 명시되지 않았다면 `null`, 기본 entry라면 `index.js`입니다. 도구는 세 종류의 app SwiftDriver 인자, 실제 핵심 Swift 컴파일 및 일반 entry의 JavaScript 빌드 기록을 함께 확인합니다. Swift 조건 설정이 누락돼도 이를 빈 값으로 바꾸지 않으며, 완전한 컴파일러와 response 증거가 없으면 거절합니다. 다른 생성 입력과 module map 등은 신뢰된 생산자 빌드 경계에 남습니다. 빌드 기록의 작성자와 source 연결 및 캡처 구간은 실행자가 원본에서 확인해야 합니다. 해시와 필드 일치만으로 작성자나 빌드 출처가 인증되지는 않습니다.

밀리초 단위의 시작과 종료 시각이 같을 수 있으며, 이는 실제 캡처 시간이 0이었다는 뜻이 아닙니다. 종료 시각이 시작보다 이르거나 캡처·해시 증거가 누락되면 검증은 실패합니다.

```sh
node scripts/ci/run-ios-production-ui-tests.mjs <udid> <OrotUITests-Runner.app> <test-products.xctestrun> <production-Orot.app> <receipt.json> <settings.json> <build.log> <captured-SwiftFileList> <result.xcresult>
```

도구는 설치된 운영 앱과 제공된 제품의 식별자·바이너리와 JavaScript 번들 해시 및 Apple SDK 심볼을 검사합니다. Simulator에서 Xcode는 검증된 운영 앱과 테스트 러너를 설치할 수 있으며 fixture 앱은 설치 대상에 포함하지 않습니다. 재설치와 앱 실행 전후 사용자 데이터 보존은 별도로 확인해야 합니다. fixture 초기화나 제거는 실행하지 않습니다. 취소 preflight는 소유한 프로세스 그룹의 신호 전달만 확인하므로 실제 Xcode와 Simulator의 종료 및 정리 결과는 별도 관측해야 합니다. 새 대화를 만들고 Apple Intelligence를 선택한 뒤 입력한 질문이 정확히 일치할 때만 한 번 전송합니다. 동의 화면이 나타나면 자동 승인하지 않고 해당 단계에서 실패합니다.

전송 전 취소 경계만 확인하려면 위 명령 끝에 `--cancellation-probe`를 명시하고, 소유한 일회용 Simulator를 사용합니다. 이 경로는 전송 기능이 없는 별도 XCTest만 선택합니다. 앱을 실행하고 접근성 snapshot이 완료된 뒤 일회성 loopback 식별자를 확인해야 해당 Xcode 프로세스 그룹에 SIGINT를 보냅니다. 준비 신호가 없는데 경과 시간만으로 전송 시점을 추정하지 않습니다. 로그는 완료된 snapshot과 소유한 테스트 프로세스의 종료를 기록합니다. 앱이 계속 실행 중이면 일회용 Simulator 정리는 별도로 확인합니다. 실제 대화 전송, SDK 응답 또는 일반 대화 테스트의 취소 성공을 뜻하지 않습니다.

일일 보고서 진입과 재시작 후 날짜 복원만 확인하려면 같은 명령 끝에 `--daily-report-entry`를 명시합니다. 개인 데이터와 설정된 제공자가 없는 소유한 새 Simulator에서만 실행합니다. 이 옵션은 전용 XCTest 하나와 해당 opt-in 환경만 선택하며, 제공자 호출 횟수나 실제 모델 동작을 증명하지 않습니다.

결과의 단계 기록은 테스트 진행 상황입니다. 도구는 실행 시간 이후의 Simulator 로그에서 허용된 native lifecycle 필드만 출력하며, 로그를 읽지 못하거나 항목이 없으면 미확인으로 남깁니다. `sdk_generation_completed`는 SDK 완료이며, 최종 검증된 답변과 출처 열기는 각각 별도 결과입니다. 기록된 요청과 bridge 호출 ID는 SDK 호출 ID가 아닙니다. 시간 범위에 다른 요청이 있었다면 어느 요청의 이벤트인지 별도 확인해야 합니다. 모델을 사용할 수 없거나 단계가 실패하면 실제 상태를 기록하고 모의 응답이나 테스트 실행 성공을 실제 모델 수락으로 취급하지 않습니다. 운영 앱의 기존 데이터와 다른 작업의 Simulator를 보존하세요.

Release 제품은 `core`, `speech`, `backup`, `fixtures`, `local-model`에서 공유합니다. Debug 제품은 `provider-data`, `health-import`, `microphone`, `provider-selection`에서 공유합니다. Speech 실행은 iOS 26.2 build 23C54와 iPhone SE 3세대를 사용하고, 나머지 프로필은 iOS 27과 iPhone 18 Pro를 사용합니다. 실행 runtime이 다르더라도 producer의 설정·flags·architecture·toolchain·entry와 제품 무결성이 같아야 공유할 수 있습니다.

`compact`와 `wide`는 가장 좁은 iPhone과 가장 넓은 iPhone에서 Core 사례를 확인하기 위해 명시적으로 선택하는 Release 프로필입니다. 둘 다 iOS 27.0(`iOS-27-0`)을 사용하며 `compact`는 iPhone SE 3세대(`iPhone-SE-3rd-generation`), `wide`는 iPhone 17 Pro Max(`iPhone-17-Pro-Max`)를 사용합니다. Core와 같은 Release 제품을 다시 빌드하지 않고 사용하며, 실행 목록과 suite, 시스템 화면 모양·fixture·실행 ID 등 선택 검사도 Core와 같습니다. Simulator 준비·소유 확인·정리는 다른 프로필처럼 각 프로필 이름으로 실행하고, 다른 프로필의 소유권 파일은 거부합니다. hosted cohort에는 포함하지 않으며 Speech의 iOS 26.2 고정은 바꾸지 않습니다.

```sh
node scripts/ci/ios-test-simulator.mjs prepare compact build/ios-compact-owner.json
node scripts/ci/run-ios-tests.mjs compact build/integration-tests-release/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-compact-owner.json build/ios-compact-ui.xcresult <OrotUITests/Class/testMethod>
node scripts/ci/ios-test-results.mjs compact build/ios-compact-ui.xcresult build/ios-compact-ui-results.json <OrotUITests/Class/testMethod>
node scripts/ci/ios-test-simulator.mjs cleanup compact build/ios-compact-owner.json
```

`wide`도 같은 명령에서 프로필 이름과 경로만 바꿉니다. 시스템 화면 모양 사례는 `node scripts/ci/run-ios-system-appearance-test.mjs <xctestrun> <owner-file> <xcresult> compact`처럼 마지막 인자로 프로필을 지정하며, 생략하면 `core`입니다.

`duo`는 명시적으로 선택하는 별도 Release 프로필입니다. iPhone Duo는 iOS 27.1 이상 런타임이 필요하므로 `iOS-27-1`과 `iPhone-Duo` 식별자를 사용합니다. Xcode와 빌드 SDK는 모두 27.2를 사용하며, Duo는 iOS 27.1 런타임, core 등 일반 iPhone 프로필은 iOS 27.0 런타임을 유지합니다. 기존 프로필의 기기·런타임·제품 호환 목록과 hosted cohort는 바꾸지 않습니다. Duo 제품은 `ios-test-duo`로 구분하고, 기본 실행 목록은 네이티브 호스트 시작, root/right rail 접근성, 한눈에 요약과 제거된 진료 준비 진입 확인, Settings 측정 패널의 다크 모드·가로 회전·큰 글씨와 카테고리 이동 (`OrotUITests/RootNavigationUITests/testSettingsLayoutTracksMeasuredDuoSpaceAndLargeText`), 계정 상태와 선택·인증 복귀 후 탐색 유지 (`OrotUITests/RootNavigationUITests/testSettingsAccountsLayoutTracksMeasuredPanels`), provider 선택이 가로 회전과 측정 패널 재배치 및 확인 후 복귀 뒤에도 유지되는 동작 (`OrotUITests/RootNavigationUITests/testSettingsProviderLayoutTracksMeasuredPanels`), 합성 계정 인증 콜백 복귀 중 창 크기 변경 후에도 선택 상태를 보존하는 동작 (`OrotUITests/ProviderSelectionUITests/testAuthSessionCancellationRouteExitRetryAndCallbackKeepSelectionExplicit`), in-flow 제공자 선택 화면의 측정 Duo 영역 재배치와 사용할 수 없는 제공자 상태 (`OrotUITests/RootNavigationUITests/testProviderSelectionOverlayKeepsUnavailableProviderDisabledAcrossMeasuredDuoReflow`), 백업 상태와 iCloud 복구 안내의 측정 영역 배치·상태 표시·큰 글씨 접근성 (`OrotUITests/RootNavigationUITests/testBackupRecoveryReflowsWithinMeasuredDuoRegionsAndRemainsReachable`), 개인정보 설정의 권한·전송 정보 표시와 추론 동의 영수증 삭제 확인 및 Duo 재배치 (`OrotUITests/SettingsPrivacyDuoUITests/testConsentConfirmationAndClearedStateSurviveDuoReflow`), Duo 기하 브리지와 질문 초안 보존, landscape 전환 중 초안 보존, Schedule 회전 후 선택 확인과 큰 글씨 접근성, 예약 선택 상세 화면의 Duo 영역 재배치 (`OrotUITests/AppointmentsUITests/testAppointmentSelectionDetailsReflowAcrossDuoGeometry`), 진료 분류 화면에서 동의 승인과 실패 시 미저장 동작 (`OrotUITests/AppointmentConsentUITests/testDisclosureBlocksProviderUntilApprovalAndNeverSavesFailedClassification`), Records 허브의 적응형 열과 큰 글씨 접근성, 건강 기록 유형과 기간 선택을 회전 후에도 보존하는 동작 (`OrotUITests/RecordsHubUITests/testHealthRecordTypeAndPeriodSurviveOrientationChanges`), 건강 기록 상세 행·기간과 복약 이력·기간의 Duo 재배치 (`OrotUITests/HealthImportDuoUITests/testHealthRecordPeriodAndRowsSurviveDuoGeometryChanges`, `OrotUITests/HealthImportDuoUITests/testMedicationHistoryAndPeriodSurviveDuoReflow`), 건강 기록에서 통합 가져오기 진입, 건강 연동 설정의 선택과 권한 안내를 다크 모드·가로 회전 후에도 유지하는 동작 (`OrotUITests/HealthImportDuoUITests/testHealthDataSettingsReflowKeepsSelectionAndPermissionDisclosure`), sync status와 복구 상태의 Duo 재배치 (`OrotUITests/SettingsSyncStatusDuoUITests/testSyncStatusAndRecoveryStayInsideDuoRegionsAcrossReflow`), 근거 출처 상세 화면의 Duo 재배치 후 원문·출처와 원래 답변 복귀 상태를 유지하는 동작 (`OrotUITests/EvidenceSourceDuoUITests/testEvidenceSourceDetailsReflowWithoutLosingReturnState`), 선택·진행 상태의 Duo 기하 변화 유지, 큰 글씨 단일 열, 사방 가림과 라이브러리 마지막 행 접근성, Back 이탈 확인, 키보드가 열린 상태의 Save 배치, 실제 오디오 공유 시트 닫기와 임시 파일 정리·원본 보존, 녹음 검토 중 창 크기 변화에도 transcript 초안과 선택을 유지하는 동작 (`OrotUITests/RecordingDuoUITests/testRecordingReviewRetainsTranscriptDraftAndSelectionAcrossWindowReflow`), Apple Speech 전사 중 Duo 재배치 후 같은 녹음 원본과 검토 전 초안을 유지하는 동작 (`OrotUITests/AutomaticTranscriptionUITests/testActiveTranscriptionSurvivesDuoReflow`), 선택한 수동 기록 이력이 측정 Duo 영역 재배치 후에도 유지되는 동작 (`OrotUITests/ManualHistoryDuoUITests/testSelectedHistorySurvivesMeasuredDuoReflow`)과 펼친 Duo에서 키보드와 페이지 동작의 배치 및 초안 취소·저장 (`OrotUITests/ManualHistoryDuoUITests/testOpenDuoPageActionsPreserveDraftAndSave`), 상담 녹음의 동의 유지와 창 크기 변화 중 라이브 세션 보존, 수동 진료 입력 초안의 Duo 재배치와 저장·취소·수정 동작 (`OrotUITests/AppointmentConsentUITests/testManualAppointmentRetainsDraftAcrossDuoReflow`)을 확인하는 사례로 구성됩니다.

`duo` 프로필의 기본 실행 인벤토리에는 `scripts/ci/duo-test-inventory.mjs`에 등록된 사례가 포함됩니다. `OrotUITests/TestHostConnectionTests/testInitialNavigationObservationOnAIJourney`는 원래 AI 여정에 진입한 뒤 최초 설정 스냅샷과 기존 navigation 관측 표식의 존재 및 구조를 한 번 기록합니다. 이 사례는 등록 목록에 포함될 뿐, XCUITest 실행이나 성공을 입증하지 않습니다. `OrotUITests/RootNavigationUITests/testRootTabRemainsAboveKeyboardAndDismissesIt`도 등록해 키보드가 열린 동안 기록 탭이 레일 안에 남고 탭 전환 시 키보드를 닫는 동작을 Duo에서 실행할 수 있습니다. 기존 Settings 자식 화면 여정 (`OrotUITests/RootNavigationUITests/testSettingsKeepsAccountsBackupAndPrivacyOnTheirOwnRoutes`)도 Core와 Duo에 각각 등록해 일반 글자에서 여섯 자식 화면의 실제 콘텐츠 경계와 레일 중심, Back 복귀, 마지막 항목 도달을 확인합니다. 기존 예약 분류·수동 목록·Back 복귀 여정 (`OrotUITests/AppointmentConsentUITests/testManualPageReturnsThroughClassificationAndScheduleToHome`)은 기존 fixtures 등록을 유지하면서 Duo에도 등록해 독립적인 자식 콘텐츠 경계를 확인합니다. 합성 건강 기록 목록·상세·가져오기 진입 경계 사례는 별도의 Duo 등록으로 일반 글자와 접근성 큰 글자에서 확인하며, 실제 가져오기나 권한 요청은 시작하지 않습니다. 합성 근거 원문 사례는 일반 글자에서 가능성 평가와 저장된 원문 선택, Back 복귀의 경계를 별도로 확인하며, 모델 호출이나 회전·키보드 입력을 요구하지 않습니다. Settings와 예약의 경계 검사는 회전·큰 글자 사례와 독립적으로 실행합니다. VoiceOver 사례는 iOS 27의 공개 `XCUIVoiceOverService`로 실제 발화와 루트·Back 탐색 및 활성화를 확인하고, 오류를 그대로 보존하며 원래 켜짐 상태를 복원합니다.

이 인벤토리는 [Settings Duo 등록](https://github.com/eunsoogi/orot/issues/277)의 `bcc2d09bd23c0660058ee516f3b08544b59b99f8`와 선행 Duo 등록, 이후 추가된 수동 진료 초안 보존, 수동 기록 이력 재배치, 질환 요약·가능성 평가, 흐름 내 제공자 선택 회귀를 반영합니다. 실제 등록 목록은 `scripts/ci/duo-test-inventory.mjs`에서 확인하세요. 등록된 테스트 사례만으로 XCUITest 실행이나 성공이 입증되지는 않습니다.

로컬 Duo 검증도 다른 작업과 겹치지 않는 제품 경로와 새 소유권 파일을 사용합니다. 실행 전후의 `simctl list -j` 결과를 별도로 보존해 소유 기기 외의 UDID·기기 유형·런타임·상태가 유지되는지 비교하세요. 준비는 선택한 런타임이 없으면 실패하며 다른 런타임으로 대체하거나 설치하지 않습니다. 검증 중 오류가 나더라도 마지막 cleanup은 실행해 기록된 소유 기기만 종료하고 삭제하세요.

```sh
node scripts/ci/build-ios-tests.mjs duo build/integration-tests-duo
node scripts/ci/ios-test-simulator.mjs prepare duo build/ios-duo-owner.json
node scripts/ci/ios-test-simulator.mjs verify duo build/ios-duo-owner.json
node scripts/ci/run-ios-tests.mjs duo build/integration-tests-duo/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-duo-owner.json build/ios-duo-launch.xcresult
node scripts/ci/ios-test-results.mjs duo build/ios-duo-launch.xcresult build/ios-duo-launch-results.json
node scripts/ci/ios-test-simulator.mjs cleanup duo build/ios-duo-owner.json
```

새 Duo Simulator는 접힌 상태로 켜지고, iOS 27.1 런타임은 XCUITest에서 접힘 각도를 읽거나 바꾸는 기능을 지원하지 않습니다. 펼친 화면이 필요한 `OrotUITests/PageActionDeletePlaceUITests/testDeleteKeepsItsPlaceOnDuoAcrossRotation`은 기본 Duo 인벤토리에 넣지 않고 단일 수락 진단으로 선택합니다. XCTest의 방향 지정은 무시되고 앱이 요청하는 회전도 UIKit이 거부하므로, 준비한 소유 Duo를 Device Hub의 Open으로 펼친 뒤 실행하고, 로그에 `OROT_DUO_ROTATE portrait` 또는 `OROT_DUO_ROTATE landscape`가 나오면 3분 안에 Rotate Right로 그 방향이 될 때까지 돌리세요. 이 사례는 녹음 상세와 식단 선택의 삭제가 동작 수·되돌리기·회전에도 같은 자리에 남는지 확인하며, 실제 앱 창의 짧은 변이 650pt보다 작으면 건너뛰지 않고 실패합니다.

한눈에 요약의 카드 끌기를 두 열에서 확인하는 `OrotUITests/OverviewWidgetDragUITests/testWidgetDragsFollowColumnsOnOpenDuo`도 같은 이유로 단일 수락 진단으로만 선택합니다. 소유 Duo를 Device Hub의 Open으로 펼친 뒤 실행하고, 로그에 `OROT_DUO_ROTATE portrait` 또는 `OROT_DUO_ROTATE landscape`가 한 번 나오면 150초 안에 Rotate Right로 그 방향이 될 때까지 돌리세요. 이 사례도 앱 창의 짧은 변이 650pt보다 작으면 건너뛰지 않고 실패합니다.

문서 사진 가져오기 검증은 기본 Duo 인벤토리와 별도로 단일 수락 진단으로 실행합니다. 새로 소유한 Duo Simulator에서 아래 실행을 선택하면 runner가 합성 사진을 소유 기기의 Photos 보관함에 추가하고, XCTest는 실제 Photos picker에서 사진을 선택합니다. 진단 결과를 확인한 뒤 소유 Simulator를 정리하세요.

```sh
TEST_RUNNER_OROT_DUO_PHOTO_VALIDATION=YES \
  node scripts/ci/run-ios-tests.mjs duo \
  build/integration-tests-duo/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun \
  build/ios-duo-owner.json \
  build/ios-duo-photo.xcresult \
  OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch
node scripts/ci/ios-test-results.mjs duo build/ios-duo-photo.xcresult build/ios-duo-photo-results.json OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch
node scripts/ci/ios-test-simulator.mjs cleanup duo build/ios-duo-owner.json
```

일반 iPhone에서는 `fixtures` 프로필에 사진 여정을 선택합니다. runner는 소유한 fixture Simulator에만 합성 사진을 넣고, XCTest가 Photos picker에서 직접 선택해 저장·복귀 후 44pt Back 배치를 확인합니다.

```sh
node scripts/ci/build-ios-tests.mjs fixtures build/integration-tests-fixtures
node scripts/ci/ios-test-simulator.mjs prepare fixtures build/ios-fixtures-owner.json
node scripts/ci/ios-test-simulator.mjs verify fixtures build/ios-fixtures-owner.json
node scripts/ci/run-ios-tests.mjs fixtures \
  build/integration-tests-fixtures/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun \
  build/ios-fixtures-owner.json \
  build/ios-iphone-photo.xcresult \
  OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch
node scripts/ci/ios-test-results.mjs fixtures build/ios-iphone-photo.xcresult build/ios-iphone-photo-results.json OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch
node scripts/ci/ios-test-simulator.mjs cleanup fixtures build/ios-fixtures-owner.json
```

실제 검증에서는 소유권 파일의 UDID를 지정한 `xcodebuild -showBuildSettings` 결과의 SDK·구성·architecture와 공개 runtime inventory의 식별자·build를 함께 읽어 확인합니다. 프로필 설정이나 단위 테스트만으로 런타임 준비·실행·종료가 확인됐다고 판단하지 않습니다.

CI의 CocoaPods 의존성 준비, `OrotTests` 제품, Production 앱, OAuth 패키지 및 Simulator 빌드는 `scripts/ci/fail-on-warning.mjs`를 거칩니다. 이 도구는 `warning:`, `WARN`, CocoaPods `[!]`, `DVTAssertions: Warning` 기록을 원문 그대로 전달하고, 자식 명령이 0으로 끝나도 발견된 경고로 실패합니다. 현재 저장소는 `AppIntent`와 `AppShortcut`을 선언하지 않습니다. Xcode 27의 `appintentsmetadataprocessor`가 내는 정확한 `Metadata extraction skipped, no AppIntents.framework dependency found` 문구는 문서화된 도구 알림으로 분류해 허용합니다. CocoaPods 설치에서는 고정된 `React-Core-prebuilt`, `ReactNativeDependencies`, `hermes-engine` podspec의 스크립트 단계 알림 세 문구도 각각 정확히 한 번씩 모두 나타날 때만 허용합니다. 이 단계들은 Debug와 Release에 맞는 사전 빌드 아카이브를 선택합니다. 하나라도 빠지거나 중복되거나 문구가 바뀌면, 또는 다른 CocoaPods 알림이나 경고가 나타나면 명령은 실패합니다. 허용된 알림도 로그에 그대로 남으며, 게이트 결과는 전체·허용·차단 경고 수를 따로 기록합니다. 자식 명령의 실패 코드는 유지하며, 취소 신호를 자식에게 전달한 뒤 종료를 기다립니다. 근거와 원시 로그는 [경고 처리 기록](../vendor/patches/warning-dispositions.md)에 있습니다.

`pnpm lint`는 모바일 앱과 패키지 및 저장소 루트의 ESLint 실행에 모두 `--max-warnings 0`을 지정해 경고를 로컬 품질 검사와 CI에서 실패로 처리합니다.

GitHub가 제공하는 임시 macOS 러너에서는 checkout 직후, 도구 설치·의존성 복원·빌드·Simulator 준비 전에 독립 단계 `Disable and verify Spotlight`의 공통 bootstrap이 한 번 실행되어 Data 볼륨의 Spotlight 색인을 해제하고 실제 상태를 확인합니다. 명령은 실제 종료와 별도 상태 확인을 기다리고 결과를 `spotlight.log`에 남깁니다. 취소는 권한 경계 안의 supervisor가 소유한 하위 프로세스 그룹만 종료하고 회수합니다. 해제를 확인하지 못하면 해당 작업은 실패합니다. 모든 workflow·재사용 workflow·로컬 composite·matrix 경로는 정책 검사로 확인합니다. 개발용 Mac과 자체 호스팅 러너에서는 이 명령을 실행하지 않으며, Simulator 내부 서비스나 색인 파일을 삭제하지 않습니다.

같은 bootstrap이 작업 시작 시각을 기록하고, iOS 테스트 제품 빌드 작업의 컴파일과 패키징은 `scripts/ci/run-ios-stage.mjs`로 실행합니다. 작업의 20분 제한은 그대로이며 각 단계의 마감은 `scripts/ci/ios-job-stages.mjs`에 정의합니다.

- 끝나지 않는 컴파일은 checkout 시작 후 1,145초, 패키징은 1,170초에 멈춥니다. 멈춘 단계는 종료 코드와 관계없이 124로 실패합니다.
- 멈출 때는 단계가 시작한 모든 프로세스를 확인합니다. 중단 신호를 보낸 뒤 컴파일은 10초, 패키징과 취소된 작업은 2초를 기다리고, 그래도 남은 `xcodebuild`와 하위 프로세스를 강제로 끝냅니다. 종료 중에 나온 출력도 로그에 남습니다.
- 시간 초과와 취소는 통과로 처리하지 않습니다. 취소 신호가 명령까지 전달되도록 workflow에서는 `exec`로 실행합니다.
- 도구 설정과 플랫폼 의존성 준비는 시간만 기록하며 자체 마감은 없습니다.

Simulator 테스트 작업도 제품 확인, Simulator 부팅, 앱 준비, 테스트, 첨부 내보내기, 정리를 같은 방식으로 실행합니다.

- 끝나지 않는 테스트는 checkout 시작 후 1,100초에 `xcodebuild`로 `SIGINT`를 보내 멈춥니다. 결과 번들을 저장할 시간으로 45초를 두고, 테스트 단계 전체는 1,155초에 끝냅니다. `xcodebuild`가 0으로 끝나도 멈춘 테스트는 124로 실패합니다.
- 앱 준비(`app-preparation`)는 시작 후 480초가 지나면 멈춘 것으로 보고 끝냅니다. 124로 실패하고, 오류 주석과 실행 요약, `stage-times.json`이 멈춤과 단계 이름을 밝힙니다. 통과로 처리하거나 다시 시도하지 않으며 계획한 테스트는 시작하지 않습니다. Mac 전체가 완전히 멈추면 타이머도 늦어지므로 제때 끝난다고 보장할 수 없습니다.
- 앱 준비의 host 테스트가 통과한 뒤 하는 Device Hub 열기는 진단용입니다. 30초 안에 끝나지 않으면 `unavailable`로 기록하고 계획한 테스트로 넘어갑니다.
- 멈추는 동안 `ps`가 답하지 않으면 알고 있는 프로세스와 프로세스 그룹이 남았는지 커널에 직접 물어, 끝낼 것이 없으면 기다리지 않습니다.
- 실패하거나 취소된 테스트 단계는 첨부 내보내기와 정리보다 먼저 로그, 단계 시간, 결과 번들을 올립니다. 멈춘 테스트에서는 첨부 내보내기를 하지 않습니다. 첨부는 결과 번들에 들어 있습니다.
- 음성 테스트의 iOS 26.2 런타임은 디스크 이미지로 내려받고, 내려받을 때 생긴 등록을 지운 뒤 `simctl runtime add`로 다시 등록합니다. Xcode가 직접 설치하면 cryptex로 등록되는데, 임시 디스크 이미지 마운트로 시작한 뒤 다시 마운트되면서 켜져 있는 Simulator가 꺼질 수 있습니다(Apple 알려진 문제 191574717).
- 테스트를 시작하기 전에 전용 Simulator가 `Booted`가 아니면 작업은 준비 실패로 끝납니다. 오류 안내에 찾은 상태와 마지막으로 성공한 Simulator 명령의 시각이 나오고, 단계 결과는 `failed`가 아니라 `simulator-stopped`입니다. `simulator-stop.json`에 상태와 런타임 마운트 방식을, `*.simulator-service.log`에 앱 준비부터 확인까지의 host Simulator 서비스 로그를 남깁니다. 다시 부팅하거나 테스트를 반복하지 않습니다. `xcodebuild`가 테스트 결과 없이 실패했을 때도 한 번 더 확인하지만, 결과가 있는 테스트와 그전에 실패한 실행은 그대로 실패로 남깁니다. 이 기록은 남긴 단계의 실패만 설명하며, 정리 같은 다른 단계나 다음 테스트 묶음에는 적용하지 않습니다. 기기가 목록에 없거나 목록을 읽지 못하면 꺼진 것으로 단정하지 않고, 그 사실과 마지막 명령의 시각만 오류 안내에 적습니다.
- `.github/actions/ios-progress-evidence`는 백그라운드 단계로 실행되어 작업 시작 후 5, 10, 15, 19분에 작은 기록을 올립니다. Mac 전체가 멈춰 작업이 강제로 끝나도 그전에 올린 기록은 남습니다. 단계 시간, 로그 끝부분, 메모리, 부하, 프로세스 이름과 사용량만 담고 명령 인자, 환경 값, 결과 번들은 담지 않습니다. 앱 준비가 시작되고 3분이 지나면 `app-preparation` 기록을 한 번 더 올립니다.
- 같은 액션이 Simulator 부팅 전에 `ios-process-reader.mjs`를 켜 작업이 끝날 때까지 둡니다. 멈춘 Mac에서 새 프로그램을 띄우지 않고 20초마다 프로세스 이름과 누적 CPU 시간만 `process-cpu.jsonl`에 남깁니다.
- 기록 단계만 `continue-on-error`를 사용합니다. 테스트 단계는 앞에서 실행되므로 그 종료 코드가 작업 결과를 정합니다. 작업의 마지막 단계가 `ios-progress.mjs finish`로 기록을 끝냅니다.
- 단계별 시작·종료와 중단을 시작한 시각은 `stages.jsonl`에 바로 기록합니다. `stage-times.json`과 실행 요약은 checkout, 설정, 플랫폼 의존성, 컴파일, 패키징, 제품 업로드 시간을 보여 줍니다.
- 빌드가 실패해도 로그, 단계별 시간, 자원 기록을 artifact로 올립니다. Xcode가 빌드 기록(`*.xcactivitylog`)을 남겼으면 함께 보존합니다.
- Release 시험 제품만 Xcode 컴파일 캐시(`scripts/ci/ios-test-compile-cache.mjs`)를 읽습니다. 기기 설치용과 배포용 빌드는 읽지 않습니다. 정확히 맞는 캐시가 없으면 Xcode와 SDK 빌드가 같은 가장 최근 캐시에서 시작합니다. 항목은 컴파일러, 플래그, 파일 내용으로 찾으므로 바뀐 파일은 다시 컴파일됩니다.
- 새 캐시는 작업의 마지막 단계에서 저장합니다. 마감에 멈춘 빌드도 컴파일한 것을 저장하므로 다음 시도가 이어서 시작합니다. 캐시 저장에 실패해도 빌드 결과는 바뀌지 않습니다.
- `compile-cache.jsonl`과 실행 요약에 캐시 종류(`exact`, `partial`, `older`, `missing`), 크기, 적중 수, 컴파일 시간을 기록합니다.
- 실패가 캐시 때문인지 의심되면 같은 실행을 `gh workflow run e2e-test.yml ... -f compile_cache=off`로 시작합니다. 이 실행은 캐시를 읽거나 저장하지 않습니다.
- 멈춘 빌드의 캐시 파일에는 Xcode가 미리 잡아 둔 빈 공간이 남아 실제보다 훨씬 크게 보입니다. 그래서 저장하기 전에 `llvm-cas --validate`로 캐시를 검사하고 닫습니다. 검사에 실패한 캐시는 저장하지 않습니다.
- 시험 작업의 명령과 제한은 바꾸지 않습니다. 시험 단계의 마감과 기록은 [#4579](https://github.com/eunsoogi/orot/issues/4579)에서 다룹니다.

로컬 Core 검증은 저장소 루트에서 다음 순서로 실행합니다. 기존 제품이나 소유권 파일과 겹치지 않는 경로를 사용하세요.

```sh
node scripts/ci/build-ios-tests.mjs core build/integration-tests-release
node scripts/ci/ios-test-simulator.mjs prepare core build/ios-core-owner.json
node scripts/ci/run-ios-state-persistence-tests.mjs build/integration-tests-release/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-core-owner.json build/ios-core-persistence && \
node scripts/ci/run-ios-recording-persistence-tests.mjs build/integration-tests-release/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-core-owner.json build/ios-core-recording-persistence && \
OROT_IOS_TEST_SUITE=integration node scripts/ci/run-ios-tests.mjs core build/integration-tests-release/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-core-owner.json build/ios-core-integration.xcresult && \
OROT_IOS_TEST_SUITE=integration node scripts/ci/ios-test-results.mjs core build/ios-core-integration.xcresult build/ios-core-integration-results.json && \
OROT_IOS_TEST_SUITE=ui node scripts/ci/run-ios-tests.mjs core build/integration-tests-release/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-core-owner.json build/ios-core-ui.xcresult && \
OROT_IOS_TEST_SUITE=ui node scripts/ci/ios-test-results.mjs core build/ios-core-ui.xcresult build/ios-core-ui-results.json
node scripts/ci/ios-test-simulator.mjs cleanup core build/ios-core-owner.json
```

진료 질문의 백그라운드 중단과 재요청은 별도 Core 진단으로 실행합니다. 새로 소유한 Simulator에서 `run-ios-tests.mjs`와 `ios-test-results.mjs`에 `OrotUITests/ConversationVisitRetryUITests/testInterruptedVisitShortcutRetriesSameAppointmentAfterForegroundReturn` 한 건을 명시합니다. 합성 요청을 보류한 뒤 홈으로 이동하고, 같은 앱 프로세스에서 네이티브 실행권 종료와 복귀를 확인합니다. 재요청은 같은 합성 예약의 검토 카드 한 개와 SQLite 완료 한 건을 확인합니다. 기존 Core 빌드, 소유권 파일 및 정리 절차를 따릅니다.

기본 실행은 실제 Home 전환 후 테스트 fixture가 기존 네이티브 API로 원래 요청의 실행권을 반납합니다. 앱의 실제 포그라운드 확인이 실행권 상실을 감지해야 하며, SQLite에는 원래 요청의 중단 사유 `lease-check-failed`와 재요청 완료 한 건이 남아야 합니다. 이 결과는 OS 자연 만료의 증거가 아닙니다. XCTest는 앱에 자체 백그라운드 실행권을 유지하므로 Simulator에서는 자연 만료가 관찰된 적이 없습니다. 자연 만료를 확인하려면 `TEST_RUNNER_OROT_TEST_VISIT_RETRY_NATURAL_EXPIRY=1`을 지정하고, SQLite의 중단 사유가 `expired`인지 따로 기록합니다.

전사 후보 검토의 영속화는 `encounter-review-persistence` 전용 cohort에서 별도로 실행합니다. 기존 state/shared persistence 묶음이 저장한 건강 관찰도 실제 충돌 검사 대상이므로 같은 데이터베이스의 다음 단계로 덧붙이지 않습니다. 다른 작업과 겹치지 않는 제품 경로와 소유권 파일을 사용하세요.

```sh
node scripts/ci/build-ios-tests.mjs core build/integration-tests-encounter-review
node scripts/ci/ios-test-simulator.mjs prepare-cohort encounter-review-persistence build/ios-encounter-review-owner.json
node scripts/ci/run-ios-encounter-review-persistence-tests.mjs build/integration-tests-encounter-review/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-encounter-review-owner.json build/ios-encounter-review-phases
node scripts/ci/ios-test-simulator.mjs cleanup encounter-review-persistence build/ios-encounter-review-owner.json
```

driver는 한 번만 초기화한 뒤 production service/controller로 seed, resume, readback을 세 앱 프로세스에서 실행합니다. JSON attachment 본문의 같은 run UUID·fixture ID·phase와 서로 다른 실제 PID를 대조하며, 복원 snapshot 전체가 seed와 일치하고 추출 호출과 자동 저장이 없음을 확인합니다. 명시적인 저장 뒤 세 번째 프로세스에서 reviewed·derived·unknown-speaker 기록과 정확한 근거를 읽고 자기 source와 연결된 자료만 삭제합니다. 단계 사이에는 초기화하지 않습니다. 어느 단계가 실패해도 소유 Simulator cleanup을 수행하고, 이후 실제 `simctl list -j`에서 기록된 UDID의 부재를 확인해 receipt를 보존하세요. 삭제 또는 부재 확인이 실패하거나 불명확하면 소유권과 실패 기록을 유지하고 다른 기기를 건드리지 않습니다.

집중 실행은 `focus_profile=ios/core`, `focus_scenario_file=scripts/ci/encounter-review-persistence-test-phases.mjs`, `focus_scenario_name=group/encounter-review-persistence`로 전체 세 단계를 선택합니다. 단일 phase 선택은 거부합니다. 네이티브 화면 여정은 기존 `recording-evidence` cohort에 등록된 `EncounterReviewUITests`가 실제 저장 녹음 목록과 navigation을 통해 검토 화면을 엽니다. 합성 모델 응답은 실제 제공자 품질의 근거가 아니며, source 등록·빌드·Simulator 실행·모델 품질의 결과를 각각 구분하세요.

두 보호 Keychain 회귀 검사는 Face ID 등록이 필요한 `authentication` suite에서 실행합니다. 하나는 `interactionNotAllowed`로 UI 없이 조회할 때 보호 항목을 거부하는지 확인하고, 다른 하나는 Keychain 조회가 띄운 Face ID 인증 창에서 일치하는 얼굴을 입력한 뒤 보호 항목 조회를 허용하는지 확인합니다. 로컬에서 아래 명령을 실행할 때는 owner 파일에 기록된 Simulator를 열고 Device 메뉴에서 Face ID 등록을 켠 뒤, prompted 사례에서 일치하는 얼굴을 입력하세요. 같은 Release Core 테스트 제품을 빌드한 뒤 다음과 같이 실행합니다.

```sh
OROT_IOS_TEST_SUITE=authentication node scripts/ci/run-ios-tests.mjs core build/integration-tests-release/Build/Products/OrotTests_iphonesimulator27.2-arm64.xctestrun build/ios-core-owner.json build/ios-core-keychain-auth.xcresult && \
OROT_IOS_TEST_SUITE=authentication node scripts/ci/ios-test-results.mjs core build/ios-core-keychain-auth.xcresult build/ios-core-keychain-auth-results.json
```

전체 Keychain authentication suite는 Full E2E workflow에서 재사용 가능한 `ios-focused.yml` 작업으로 실행합니다. hosted 작업은 Device Hub를 열고 생성된 owner Simulator를 확인한 뒤 Face ID를 등록합니다. 두 보호 쿼리 동안 Device Hub의 `Authorized with Face ID` 입력을 보내며, 창이나 메뉴 조작을 확인할 수 없으면 테스트를 중단합니다. 로컬 명령은 위의 수동 Face ID 절차를 따릅니다.

Keychain authentication은 전체 cohort 계획과 별도로 두 개의 보호 쿼리 결과를 기록합니다. Full receipt는 두 관측, 같은 run·attempt의 테스트 결과 bundle, owner Simulator와 성공한 Face ID 입력 로그를 함께 검증합니다. 해당 task가 소유한 Simulator만 사용하고 owner 파일을 통해 정리하세요. 테스트는 합성 데이터만 저장합니다.

제품과 의존성을 준비한 뒤 기록된 기기만 부팅합니다. hosted 실행은 승인된 runtime을 확인한 뒤 공개 `simctl runtime dyld_shared_cache update <runtime>` 명령이 끝나야 Simulator를 생성·부팅합니다. 선택한 runtime만 대상으로 하며 강제 재생성이나 삭제는 하지 않습니다. 이 준비 시간과 resource samples도 전체 비용에 포함하고, 개발용 Mac과 자체 호스팅 러너에서는 이 단계를 추가하지 않습니다. `test-without-building`은 consumer에서 다시 컴파일하지 않습니다. CI는 run·attempt·source와 build input·제품 digest를 검증한 뒤 Simulator를 생성하며, 검증 실패를 빌드나 다른 제품으로 대체하지 않습니다. 실행은 한 destination과 worker를 사용하고 첫 실패·결과 bundle·첨부 자료·단계 시간·resource samples를 보존합니다.

Speech 자산 준비는 설치를 한 번 요청하고 실제 완료·오류·취소를 기다립니다. 테스트 준비용 180초 제한은 두지 않습니다. 요청 직전과 성공·실패 시점의 공개 `Progress` 수치를 첨부하며, 이 단위를 다운로드 바이트나 설치 성공으로 해석하지 않습니다. 준비 실행 중에는 소유 Simulator의 Orot 진단과 관측된 자산·Speech 프로세스의 공개 로그를 최대 8 MiB까지 보존합니다. 수집기 자체에 90분 상한을 두고 테스트 종료 시 해당 자식 프로세스만 정리합니다. 수집 실패·잘림·종료 확인 실패는 별도로 기록하며 원래 테스트 결과를 바꾸지 않습니다.

UI XCTest는 검증된 소유 Simulator의 `log stream`을 첫 실행 전에 시작해 앱·XCTest runner와 SpringBoard·FrontBoard·RunningBoard의 시작 이벤트를 결과 및 fixture 정리까지 수집합니다. 직접 실행 결과에는 `.lifecycle.log`와 `.lifecycle.log.json`을, fixture 결과에는 `session.xcresult.lifecycle.log`와 `session.xcresult.lifecycle.log.json`을 저장합니다. 로그 본문은 8 MiB 최근 기록으로 제한하고 수집기는 최대 90분 뒤 종료합니다. macOS 기본 개인정보 가림을 유지하며, receipt에는 invocation·기기·테스트·실행 출처와 수집 상태·잘림·정리 상태를 기록합니다. 이벤트가 없으면 `no-events`로 남기며 앱 시작이 정상이라는 뜻은 아닙니다. 실패나 종료 확인 누락도 receipt에 남기고 원래 XCTest 결과는 보존합니다.

Backup runner의 소유 destination 검사가 실패하면 `artifacts/ios-cohort/results/backup-state-failures.jsonl`에 run·attempt·source, phase·시각, owner 검증 상태와 관측 state를 기록합니다. 검증된 UDID만 대상으로 관측 시각 직전 60초의 호스트 `CoreSimulatorService` 로그를 수집하며 기본 개인정보 가림, 3초 실행 제한, 256 KiB 출력 제한, 최대 64개 이벤트를 적용합니다. owner 검증 또는 로그 수집이 불가능하면 identity/state scope 또는 host `unavailable`을 남깁니다. `empty`나 `unavailable`은 정상 상태나 원인을 뜻하지 않습니다. Guest stream receipt, host lifecycle events, collector 종료와 저장소 cleanup은 서로 다른 필드이며 진단은 원래 guard 오류를 바꾸지 않습니다.

테스트 실행은 `-test-timeouts-enabled NO`를 명시하고 사례별 실행 허용 시간을 지정하지 않습니다. UI 조건·native broker·asset 설치·앱 receipt·일반 준비 명령은 실제 결과를 기다립니다. UI의 50ms run-loop 양보와 receipt의 50ms 확인 간격은 관측 주기이며 완료 제한이 아닙니다. receipt 대기 중에는 현재 토큰의 receipt 존재 여부와 `simctl launch`가 반환한 실제 PID의 생존을 반복 확인합니다. receipt를 읽고 검증·삭제하기 직전에는 새 `simctl list -j` 결과로 승인 runtime, 기기 이름·UDID·유형 ID와 `Booted` 상태를 확인하고, 각 Simulator 변경 명령 직전에도 소유권을 새로 확인합니다. 소유권 또는 부팅 손실, 다른 PID의 receipt, 프로세스 종료와 오류는 실패합니다. 끝나지 않은 조건을 성공으로 처리하지 않습니다. Apple 내부 접근성 IPC의 자체 중단·runner crash는 이 정책으로 해결됐다고 해석하지 않습니다.

공통 XCTest 준비·종료 단계는 호스트 소켓 대기를 별도 작업에서 수행해 메인 실행 흐름의 앱 상태 통지를 막지 않습니다. UI fixture 준비는 호스트 응답 뒤에도 XCTest가 `com.orot.mobile`의 `.notRunning` 상태를 직접 관측해야 본문에 진입합니다. 호스트 명령 완료와 XCTest의 상태 반영은 서로 다른 경계입니다. 이 관측에는 경과 시간 제한이나 앱 실행 재시도를 추가하지 않습니다. 실제 XCTest를 사용하는 메인 실행 흐름 회귀 검사는 macOS와 Xcode에서 `node --test scripts/ci/tests/ios-test-fixture-runloop.test.mjs`로 실행합니다. Apple XCTest가 없는 Linux에서는 이 검사만 실행하지 않으며, 현재 iOS inventory의 필수 실행에는 영향을 주지 않습니다.

전체 hosted job의 `timeout-minutes`는 VM 실행·취소·artifact 및 소유 기기 정리를 위한 바깥 경계로 유지합니다. 실패 뒤 선택적으로 수집하는 설치 상태 5초·앱 로그 30초, resource sample 10초, 진단 수집기의 용량·수명과 종료 유예는 보조 관측과 소유 자식 정리만 제한합니다. 이들은 테스트 성공을 만들거나 본문을 재시도하지 않으며 관측 실패는 별도로 남깁니다. 제품의 25초 녹음 자동 종료와 실제 Speech 서비스 취소는 제품 요구사항으로 유지합니다.

녹음 Stop 검증의 `seed`·`route` 진입점은 전용 Simulator 빌드에서 합성 전체 음원만 실제 `AVAudioPlayer`로 반복 재생합니다. 사용자 Stop을 누를 때까지 음원의 짧은 수명에 의존하지 않으며, `resume` 진입점은 같은 저장 파일을 한 번 재생해 자연 종료를 검증합니다. 전용 fixture는 실제 native progress와 종료 Promise를 지속되는 관측 값으로 남깁니다. 정확한 `00:01` 표시는 컴포넌트 검증에서 유지하고, E2E는 실제 재생 위치·명시적 Stop·자연 종료·재시작을 확인합니다.

테스트 실행 helper는 호출마다 새 UUID를 전달합니다. 테스트 target에만 포함되는 공통 기본 클래스는 현재 사례 이름을 해당 runner의 컨테이너에 기록하고, 정리 단계까지 성공했을 때 지웁니다. 실패나 runner 크래시가 남긴 기록은 같은 호출의 후속 본문을 건너뛰게 합니다. 원래 실패와 미실행 사례는 결과에 남으며, 누락·건너뜀은 기존 결과 검증에서 통과하지 못합니다. runner가 기본 설정에 도달하기 전의 시작 실패는 이 기록으로 차단할 수 없습니다. Core 통합·UI 검증은 독립 작업으로 실행합니다. Speech는 자산 준비와 native 인식이 성공해야 실제 인식 자료를 사용하는 UI·새 프로세스 readback 단계를 실행합니다. 각 target은 서로 다른 컨테이너를 사용합니다. Xcode에서 테스트를 직접 실행할 때도 새 `OROT_IOS_TEST_INVOCATION` UUID를 runner 환경에 지정해야 합니다.

`fixtures`, `health-import`, `microphone`, `provider-selection`은 `run-ios-fixture-tests.mjs`로 실행합니다. 일반 Release UI 사례는 설치된 제품을 유지하고, React가 시작되기 전에 앱 소유 DB·WAL·SHM·녹음·삭제 대기열·내보내기 사본·Keychain 항목·설정과 권한을 초기화합니다. helper는 실제 부재와 권한 미결정 상태를 읽어 확인하며, 같은 묶음의 다음 사례가 시작할 때 한 번만 초기화합니다. 마지막 사례와 실패 직후에는 바로 정리합니다. 저장소 생성·schema migration·키 수명주기·native permission 사례는 전체 재설치와 Keychain 초기화를 유지합니다. Backup snapshot과 local-model 재실행 단계는 전용 helper의 순서대로 자료를 이어받습니다. 다른 프로필의 기기나 다른 앱을 초기화하지 마세요.

Core의 `state-persistence`는 명시적인 fresh-install 단계에서 실제 SQLCipher 저장소·메모리·UTF-8 checkpoint를 만들고, 세 개의 서로 다른 앱 프로세스에서 복원·노드 재실행 방지·삭제 후 검색 부재를 확인합니다. `isolation`은 실제 DB·파일·키·설정·권한 오염을 넣은 뒤 제거와 외부 sentinel 보존, 새 DB 키 생성을 확인합니다. 두 XCTest 앱 프로세스가 각각 React와 DB를 열기 전에 자기 상태를 초기화하고 같은 프로세스의 전후 영수증을 남깁니다. 별도 초기화 앱 실행의 상태를 다음 프로세스에 넘기지 않습니다. 호스트는 각 XCTest 전에 권한을 초기화하고, 실제 DB 프로세스가 종료된 뒤 파일·Keychain 오염을 한 번 주입합니다. 설정 오염과 외부 설정 sentinel은 초기화를 수행할 네이티브 프로세스가 직접 준비하며, 별도 프로세스의 설정 저장 상태를 전제로 하지 않습니다. 설정은 명시된 소유 키만 지우며 외부 파일·Keychain·설정 sentinel은 보존합니다. 초기화 직후와 React 시작 후의 실제 XCTest 프로세스에서 소유 키의 부재를 각각 확인합니다. `recording-persistence`는 수정 이력·stale evidence·메모리 무효화·삭제와 중단된 export 사본을 두 프로세스에서 확인합니다. 상태를 이어받는 단계 사이에는 초기화하지 않으며, 같은 프로세스이거나 앞 단계의 영수증이 없으면 실패합니다. Speech의 `journey`도 실제 화면 정지·저장과 실제 Apple Speech 연결을 한 번 실행한 뒤 별도 앱 프로세스에서 모든 저장 필드와 네이티브 Speech 요청 수 0을 확인합니다.

화면 모드 검증은 XCTest의 공개 기기 API로 모드를 변경하고 실제 읽기 값을 확인합니다. 명시적으로 켠 테스트 진입점은 해당 값을 같은 앱 창에 다시 적용하고, 실제 UIKit trait으로 React Native 테마 알림을 갱신합니다. 실행기 호출마다 분리한 UUID 알림 채널을 사용하며 설정 앱이나 프로세스 재시작은 필요하지 않습니다. 기기·UIKit 창·앱의 실제 `useColorScheme` 값, 창 재적용 방식과 횟수를 남깁니다. 원래 기기 모드와 창의 override를 복원하고 기존 화면 동작·저장 상태·레이아웃 검증을 수행합니다. 이 보정은 테스트 제품에만 포함되며 OS가 모드를 앱에 자동 전달했다는 증거로 해석하지 않습니다.

마이크 진단은 첫 시스템 권한 응답이 앱의 비활성·활성 전환보다 먼저 도착할 수 있으므로, 권한 허용과 이후 앱 활성화를 모두 확인한 뒤 실제 녹음을 시작합니다. 이미 권한이 결정되어 있고 앱이 활성 상태이면 새 전환을 기다리지 않습니다. 거부나 취소는 한 번만 처리하며, 실제 녹음 중의 중단·파일 정리와 기존 25초 제한은 유지합니다. 이 준비 절차는 테스트 전용 모듈에만 적용합니다.

전체 CI는 Core 목록에 포함된 원래 Hermes 연결 사례를 실행하며, 같은 사례를 별도 UI 준비 단계에서 반복하거나 Device Hub를 추가로 실행하지 않습니다. 연결 사례의 성공은 접근성 준비 완료를 뜻하지 않습니다. UI 검증은 실제 버튼·스크롤 영역·키보드와 시스템 창의 관측 조건을 기다립니다. 합성 Calendar·HealthKit 자료나 계정 응답을 사용한 결과는 실제 개인 자료·계정·물리 기기의 검증과 구분합니다. Apple 모델 준비 실패, 인식 실패와 UI 입력·복귀 실패도 별도로 기록합니다. Keychain 인증은 Full E2E 실행의 별도 인증 작업으로 검증합니다.

CI의 공개 E2E 실행은 `main`에서 사람이 시작하는 Full workflow입니다. PR, push, 다른 브랜치의 수동 dispatch는 Mac E2E 실행을 시작하지 않습니다. 단일 사례의 개발 확인은 로컬 명령으로 수행하며, 수동 Full과 집중 결과는 release 증거로 사용할 수 없습니다.

Full E2E의 현재 계획은 27개 cohort에 333개의 고유 XCTest 사례를 각각 한 번씩 배정합니다. 두 Keychain authentication 사례는 별도 suite와 receipt로 기록합니다. 세 문서 가져오기 여정은 여러 profile에서 사용되더라도 전체 계획에서는 한 번만 배정합니다. 정확한 현재 identifier와 cohort 분배는 [iOS 실행 계획](../scripts/ci/ios-test-execution-plan.mjs)과 [inventory](../scripts/ci/ios-test-inventory.mjs)에 있습니다. PR과 main push는 Mac E2E runner를 시작하지 않으며, E2E 실행은 release 증거로 쓰지 않습니다. release 조건은 [release 검증 안내](releasing.md#integration-test-evidence)에 있습니다.

실제 실행·초기화 driver는 Apple 도구를 호출하기 전에 새 `simctl list -j` 응답의 runtime과 기기 정보를 함께 확인합니다. Simulator를 변경하지 않는 cohort 조정기는 소유권 계약만 확인하며 같은 상태 조회를 중복 실행하지 않습니다. fixture의 초기화·삭제 전 검증 결과를 다음 변경까지 캐시하지 않습니다. Simulator 명령은 시작·종료 시점과 소요 시간·종료 상태를 stderr에 남기며, stdout을 사용하는 기존 호출 결과와 분리합니다. UI 위치는 같은 판정이나 제스처 준비 안에서 한 번 읽고, 다음 판정이나 제스처 뒤에는 다시 관측합니다. 이 변경의 실제 시간 절감 여부는 동일한 검증 범위의 실행 자료로 판단합니다.

테스트의 Foundation Models 호출은 `OROT_TESTS`로 컴파일한 Simulator 제품에서만 mock으로 대체합니다. 정해진 원본 문자열·JSON·스트리밍 snapshot·오류를 SDK 호출 경계에 주입하고, 실제 JavaScript 직렬화·React Native 브리지·스키마 처리·응답 정규화·요청 취소와 앱 workflow를 검증합니다. 지정하지 않은 요청, 다른 요청에 속한 응답, 남은 응답은 실패입니다. 생성 결과의 출처 보존, 스트리밍 완료·취소·재작성 거부, 사용 불가·오류 처리, Calendar 분류·중복 없는 저장·근거가 연결된 질문과 RAG 연결을 확인합니다. RAG의 Europe PMC 조회는 테스트 전용 HTTP 전송 함수가 합성 응답을 반환하며, 실제 서비스의 응답 파싱·근거 매핑·동의·인용 검증을 그대로 실행합니다. 예상하지 않은 검색어·endpoint·추가 데이터·중복 요청은 네트워크로 전달하지 않고 테스트를 실패시킵니다. 결과에는 `literatureExecution=mock`을 기록하며, 통과 결과는 Europe PMC의 실제 가용성을 증명하지 않습니다. 운영 앱은 기존 HTTPS endpoint와 동의 흐름을 유지하고 이 테스트 전용 전송 함수를 사용하지 않습니다.

일반 CI는 호스트 Apple Intelligence 지원·활성화·모델 다운로드나 CLI 약관 동의를 요구하지 않습니다. 결과에는 `modelExecution=mock`, `actualModel=not-run`을 남기며 실제 Apple 모델의 응답 품질이나 추론 실행을 검증했다고 해석하지 않습니다. 제품 빌드의 기본 경로는 실제 Apple SDK를 사용합니다. 빌드 후 앱에 연결된 기호를 검사하여 생산용 제품에는 mock 제어 endpoint가 없고 실제 `LanguageModelSession`이 연결되어 있으며, 테스트 제품에는 반대로 mock만 연결되어 있음을 확인합니다. PR의 정책 검사는 Mac 없이 앱 소스를 읽어, 이 제외 조건 밖에서 `LanguageModelSession`을 이름으로 쓰면 실패합니다. 실행 인자나 환경 변수로 생산용 앱의 mock을 켤 수 없습니다.

Full E2E graph는 Debug·Release·Production·OAuth 빌드 작업 4개, 기능별 iOS 실행 cohort 27개, OAuth 실행 1개, 마지막에 직렬 실행하는 Keychain authentication 작업으로 구성됩니다. 모든 실행은 호환되는 빌드 산출물만 사용하며 workflow의 macOS concurrency 설정을 공유합니다.

Release 관측은 21개 기능 cohort에 배정됩니다. Debug의 28개와 Speech의 9개 관측은 각각 다섯 개 Debug cohort와 하나의 Speech cohort에서 실행합니다. Core UI cohort에는 루트 네비게이션, test-host, journal gesture와 공용 차트와 SVG 사례 7개가 포함됩니다. 녹음 내보내기, 전사 근거 및 후보 검토의 6개 사례는 별도의 `recording-evidence` cohort에 배정합니다. Navigation은 Features·Routes·Accessibility·Imports, Calendar는 Consent·Appointments·수동 병력 및 문서 가져오기, Questions는 Review·Conversation·Accessibility·Literature, Recordings는 Controls·Review·Playback으로 나누며 각 XCTest 메서드 안의 모드 변경·재시작·복원·동의 검증은 분리하지 않습니다. 각 작업은 전용 Simulator 하나를 사용합니다. UI fixture 63개는 Navigation·Recordings·Questions·Calendar와 독립된 사례별 초기화를 유지합니다. `run-ios-fixture-tests.mjs`를 사용하는 네 프로필의 독립 UI 사례와 Backup의 독립된 첫 세 사례는 선택한 묶음마다 XCTest 실행기를 한 번 시작합니다. 실행기의 공통 XCTest 준비·종료 경계는 호스트가 먼저 연 loopback 소켓에 사례마다 연결해 기존 초기화·정리를 기다립니다. 세션·요청 UUID가 일치하는 응답만 인정하며, 호스트 종료로 연결이 끊기거나 응답이 잘못되면 실패합니다. 파일 반복 조회나 별도 생존 확인, 고정 대기 제한은 추가하지 않습니다. 앱 재시작이나 assertion은 변경하지 않으며, 첫 실패 뒤의 기존 fail-fast 표식은 후속 준비를 막습니다. 요청·준비·정리 실패와 원본 xcresult의 실패·skip·미실행은 성공으로 처리하지 않습니다. Backup 복원과 local-model 재실행은 실제 데이터 의존이 있어 원래 순서를 유지합니다. Persistence는 저장 상태 3단계와 녹음 자료 2단계를 3개의 새 프로세스로 묶습니다. 첫 설치·키 생성은 첫 프로세스에서 단독 검증하고, 다음 두 프로세스는 서로 다른 UUID를 쓰는 저장 상태와 녹음 자료 검증을 함께 실행합니다. 단계 사이에는 초기화하지 않으며 두 영역의 실제 PID와 원래 판정 결과를 모두 확인합니다. 특정 fixture 묶음은 `focus_profile=ios/fixtures`, `focus_scenario_file=scripts/ci/ios-test-fixture-groups.mjs`, `focus_scenario_name=group/<group>`으로 선택하며, `all`은 UI 63개 전체를 14개 독립 작업으로 선택합니다. 독립 선택 실행의 상태 그룹은 각각 `scripts/ci/state-persistence-test-phases.mjs`와 `group/state-persistence`, `scripts/ci/recording-persistence-test-phases.mjs`와 `group/recording-persistence`를 지정합니다. Speech는 `scripts/ci/speech-journey-test-phases.mjs`와 `group/journey`를 지정하며 단일 단계 선택은 허용하지 않습니다.

각 cohort runner는 계획된 task의 실행 모드, suite와 XCTest target을 바탕으로 UI host 준비가 필요한지 판단합니다. UI 작업이 있으면 준비 helper를 한 번 실행하고, 같은 runner process의 이후 UI task에서는 완료 상태만 재사용합니다. 시작 시 기존 `artifacts/ios-cohort/ui-preparation` 디렉터리가 있으면 그 결과를 재사용하지 않고 실패합니다. 이번 실행에서 helper가 만든 host XCTest JSON과 원본 `.xcresult`의 정확한 host 사례가 모두 통과해야 계획된 테스트를 시작합니다. host XCTest 결과와 DeviceHub 실행 여부는 계획된 결과와 분리해 보존합니다.

## 전체 CI와 제품 재사용

Production의 signing defaults 검증은 별도 20분 선행 작업에서 기존 Debug·Release 및 Simulator·iPhoneOS의 실제 workspace 설정을 확인합니다. 생성된 Pods 프로젝트와 xcconfig가 필요하므로 고정 의존성 준비는 두 호스트에서 수행하지만 앱 빌드는 반복하지 않습니다. source SHA·run·attempt·입력 digest·실제 생성된 signing 설정 fingerprint·실제 Xcode/SDK가 일치하는 검증 근거만 Production receipt에 결합하며, 누락·불일치·실패·취소·건너뛰기는 성공으로 처리하지 않습니다. 이는 암호학적 서명이 아닌 실행 출처 검증입니다. 두 작업 모두 20분 제한을 유지하며 전체 대기시간과 의존성 설치 비용은 늘어납니다. 관측된 cold build 자체가 약 19분 50초를 사용했으므로 분리만으로 이후 hosted 완료를 보장하지 않습니다.

Full E2E graph의 각 독립 Mac 작업에는 최대 20분의 GitHub Actions 하드리밋을 적용합니다. Questions의 Conversation은 composer·화면 모드 전환 메서드를, Accessibility는 키보드·큰 글자 메서드를 완전한 단위로 나누어 실행합니다. 모든 28개 cohort를 실행하고 auth suite를 별도 job으로 마친 뒤 전체 receipt를 검증합니다. 빌드·Simulator 준비·테스트·정리를 포함한 작업 시간이며, 취소나 미실행은 통과로 집계하지 않습니다.

`E2E Test`는 사람이 `workflow_dispatch`로만 시작합니다. 수동 Full은 `main`에서만 실행합니다. 다른 브랜치는 명시적으로 candidate 모드를 선택한 경우에만 제한된 Mac 검증을 시작합니다. PR이나 main push는 E2E를 시작하지 않습니다. E2E는 PR 필수 검사에 포함하지 않습니다. release workflow는 E2E 결과를 읽지 않습니다.

Full E2E의 cohort 및 build job들은 기존 concurrency 그룹 안에서 실행합니다. Keychain authentication job은 네 제품 producer와 28개 cohort executor가 끝난 뒤 실행해 다섯 개 macOS 슬롯 안에서 이어집니다. 이 job이 만든 run·attempt별 focused artifact는 Full receipt에 검증되어 두 Keychain 관측과 실제 Face ID 입력 근거를 기록합니다.

시험 작업이 Mac을 배정받지 못했거나 실패해 그 작업만 다시 실행하면, 새 시도는 같은 실행의 앞 시도가 만든 제품을 내려받고 다시 빌드하지 않습니다. 각 작업은 자기가 올린 산출물의 전체 이름을 출력으로 넘기고, [ios-run-artifact.mjs](../scripts/ci/ios-run-artifact.mjs)가 그 이름이 같은 실행의 현재 또는 앞 시도 것인지 확인합니다. 제품은 커밋, 실행, 빌드 설정, 입력, 도구와 해시가 모두 같아야 하며 하나라도 다르거나 산출물이 없으면(제품 보관 기간 7일) 이유를 남기고 실패합니다. 빌드 작업이 다시 돌면 뒤따르는 시험은 새 제품을 씁니다. 결과 확인 작업은 cohort마다 가장 새 시도의 결과를 쓰고, 제품보다 오래된 결과는 거절합니다. 보관된 실행의 보고서(`mode: report`)에는 선택 작업이 실제로 돈 시도 번호를 넣어야 합니다.

시험이 빌드보다 뒤 시도에서 돌았으면 실행 요약에 시험 시도, 빌드 시도와 앞 시도에서 같은 작업이 어떻게 끝났는지(실제 실패, Mac 미배정, 시간 초과, 취소)를 적습니다. [ios-test-attempts.mjs](../scripts/ci/ios-test-attempts.mjs)가 만드는 안내일 뿐 결과와 검사를 바꾸지 않으며, 재실행이 없으면 나오지 않습니다. 실패한 시험이 같은 커밋의 재실행에서 통과하면 불안정한 시험일 수 있으므로 실행 링크와 함께 별도 이슈로 남깁니다.

Production 빌드는 기본 entry·flags의 앱, 실제 Apple SDK 연결, 기본 Keychain 설정을 검증합니다. OAuth 빌드는 별도 DerivedData에서 Simulator harness와 macOS XCTest bundle을 컴파일하고 정확한 test inventory·내장 fixture·source·run·attempt·toolchain·digest를 함께 전달합니다. OAuth 실행은 이를 검증한 뒤 별도 VM에서 68개 package 테스트를 컴파일 없이 실행합니다. 실행 결과와 두 빌드 의무는 Linux의 Build 상태가 함께 검증합니다. Production과 OAuth는 Debug·Release producer의 선행 조건이 아니며 모두 최종 통과 조건으로 남습니다. 독립 iOS 컴파일이나 테스트 실패가 완료된 생산용 결과를 지우지 않습니다.

production 캐시는 복원과 저장을 분리합니다. 캐시에 포함되는 기본 앱의 빌드·Apple SDK 연결·Keychain 의무와 manifest 검증이 성공하면 전용 빌드 작업에서 DerivedData·Pods를 저장합니다. 별도로 전달하는 OAuth 제품은 이 캐시에 포함하지 않으며 OAuth 실행 성공은 최종 Build와 전체 집계에서 요구합니다. 앞 단계가 실패하거나 production이 아닌 실행은 저장하지 않고, 정확한 cache key가 이미 있으면 중복 저장하지 않습니다. 이후 테스트 실패는 전체 검증을 실패로 유지합니다. 실제 재사용 여부는 다음 실행의 cache hit, 입력·제품 검증, `app_reusable`과 컴파일 생략을 확인하며 저장·복원 비용도 함께 측정합니다.

cohort의 한 단계나 독립 fixture 사례가 실패하면 원래 로그와 결과를 보존하고 소유한 자료를 정리한 뒤 후속 실행을 중단합니다. 실행하지 않은 cohort 단계는 `not-run`, fixture는 `notRun` 목록에 기록하며 성공으로 집계하지 않습니다. 한 `xcodebuild` 호출 내부에서 여러 사례가 실행되는 경계는 별도이며, 이 스케줄링 중단만으로 모든 사례가 첫 실패 순간에 중단됐다고 주장하지 않습니다. 실패·누락·skip·취소·오래된 결과가 있으면 전체 검증은 실패합니다. Backup restore와 local-model 재실행의 종속 단계는 전용 순서를 유지합니다. Provider 프로필의 8개 원래 테스트도 필수입니다. Foundation Models 관련 네 사례는 명시적인 mock 응답으로 앱·브리지·workflow를 검증합니다. mock 결과를 실제 Apple 모델 실행으로 표시하거나, 실패한 앱 동작을 skip으로 처리하지 않습니다. Speech와 다른 원래 검증의 실제 실행 요구는 유지합니다.

원래 55개 요구사항과 revision-scoped coverage evidence는 [iOS 검증 목록](ios-validation.md)에 보존합니다. 현재 full plan의 정확한 사례와 cohort는 [iOS 실행 계획](../scripts/ci/ios-test-execution-plan.mjs)과 [inventory](../scripts/ci/ios-test-inventory.mjs)에 정의합니다. Full receipt는 같은 workflow run·attempt의 cohort 결과와 별도 Keychain authentication receipt를 검증하며, 다른 실행의 결과를 Full 성공으로 재사용하지 않습니다.

Release 검증은 해당 workflow가 실행된 정확한 main SHA에서 가장 최근 `Integration Test`가 성공했을 것을 요구합니다. 매일 예약된 실행과 `main`에서 사람이 시작한 실행을 모두 인정합니다. main이 앞서 나가면 새 SHA의 `Integration Test`가 성공할 때까지 release가 실패합니다. UI·E2E 실행은 개발 증거이며 Release가 읽지 않습니다. 이전 SHA 결과를 새 SHA 증거로 재사용하지 않습니다.

## PR 검사와 Full E2E

자동 CI는 단위·통합 테스트만 실행합니다. 화면 테스트와 E2E는 개발 중에 사람이 직접 실행하는 확인 자료이며, 머지 조건이 아닙니다.

- **자동 실행 금지**: `schedule`, `push`, `pull_request`, `workflow_run`으로 화면 테스트나 E2E를 시작하거나 다시 실행하지 않습니다. `automatic-ui-test-starts.test.mjs`가 이 규칙을 지킵니다.
- **직접 실행**: `E2E Test`를 `workflow_dispatch`로 시작합니다. `main`의 Full, Draft PR 하나의 candidate, 보관된 실행의 report 세 가지 모드가 있습니다.
- **매일 실행하는 통합 테스트**: `Integration Test`(integration-test.yml)는 화면을 조작하지 않지만 Mac이 필요한 테스트를 매일 18:47 UTC에 실행합니다. `OrotIntegrationTests`의 Core, Persistence, Encounter review persistence, Local model, Provider와 Speech, Keychain authentication, OAuth, Production 빌드 검사가 대상입니다. 손으로도 시작할 수 있습니다.
- **예외**: `AutomaticSpeechPersistenceTests`는 앞선 화면 여정이 저장한 값을 읽으므로 그 여정과 함께 `E2E Test`에서만 실행합니다.
- **실패 표시**: 하나라도 실패, 취소, 건너뜀 또는 누락이면 `Validate / Complete`가 실패합니다. PR 필수 검사는 아닙니다.

Full E2E 내부의 Validate 결과는 전체 workflow의 성공을 구성하지만 PR branch protection 필수 상태는 아닙니다. 현재 PR 필수 검사 16개는 Code Quality, Unit Test, Policy Check에 속합니다. Full receipt는 현재 cohort plan의 모든 관측, OAuth 실행, 별도 Keychain authentication 결과와 Face ID 입력 근거가 성공했을 때만 생성됩니다.

`Code Quality`·`Policy Check`·`Unit Test`는 PR과 main push에서 실행합니다. `E2E Test`는 수동 `workflow_dispatch`만 사용하며, PR에서 E2E 결과를 기다리지 않습니다. release workflow는 E2E 대신 exact target SHA의 성공한 `Integration Test`를 요구합니다.

### 모바일 테스트 실행 시간

`Unit Test`는 모바일 테스트 전체를 Jest의 `--shard`로 다섯 작업에 나눕니다. 가장 오래 걸리는 파일 20개는 정해 둔 작업에서 실행하고, 나머지는 Jest가 파일 경로만으로 작업을 정합니다. 새 파일이나 이름이 바뀐 파일도 정확히 한 작업에서 실행합니다. 측정값과 채택하지 않은 방법은 [CI 성능 기록](ci-performance.md#mobile-shard-workers-and-transform-cache-4468)에 있습니다.

- **고정 목록**: [`scripts/jest/fixed-mobile-shards.cjs`](../scripts/jest/fixed-mobile-shards.cjs)에 파일 이름과 작업 번호만 적습니다. 시간 값은 저장소에 넣지 않습니다. 목록의 파일이 없으면 CI 스크립트 테스트가 실패하므로, 파일을 옮기거나 지우는 PR에서 항목도 함께 고칩니다.
- **목록 갱신**: 목록에 없는 파일이 200초를 넘으면 작업이 경고로 이름을 알리고 실패하지는 않습니다. 경고가 여러 실행에서 이어지면 성공한 최근 실행의 로그에서 파일별 시간을 읽고, 다섯 작업의 합이 비슷해지도록 번호를 정합니다. 서버마다 속도가 달라 한 실행의 시간만으로 정하지 않습니다. 근거로 쓴 실행 번호는 PR에 적습니다.
- **작업자 수**: CI에서는 코어의 75%를 사용합니다. 모든 코어를 쓰면 약 9% 빨라지지만, 저장과 읽기의 시간을 재는 테스트가 실패할 수 있어 코어 하나를 남깁니다.
- **변환 캐시**: `main`의 매일 실행과 수동 실행이 작업별로 변환한 코드를 저장하고, PR은 같은 번호의 작업 것만 복원합니다. 키에는 Node, 잠금 파일, 패치, Jest와 Babel 설정, 변환기가 들어갑니다. 이 입력이 바뀌면 다음 저장까지 캐시 없이 실행합니다.
- **오래되거나 손상된 캐시**: Jest가 파일마다 내용 키와 체크섬을 확인하고 맞지 않으면 다시 변환합니다. 복원에 실패해도 시간만 더 걸립니다.
- **캐시를 쓰지 않는 실행**: `main` push는 테스트 지도를 수집하느라 변환 결과가 다르고, 매일 실행과 `Release`는 처음부터 변환합니다.

### 삭제 위치 반복 테스트

`apps/mobile/src/storage`의 일부 테스트는 데이터베이스 호출마다 답변 전체를 다시 실행하면서, 그 호출 바로 앞에서 기억을 삭제합니다. 같은 결과임이 실행 중에 확인된 위치는 건너뜁니다(#4721).

- **건너뛰는 조건**: 실제로 실행한 두 위치 사이의 호출이 모두 단순 읽기이고, 삭제가 있을 때와 없을 때 같은 행을 돌려줘야 합니다. 두 위치의 이후 호출과 결과도 같아야 합니다. 다르면 그 사이를 더 실행합니다. 표본만 골라 실행하지 않습니다. 규칙은 [`deletionPositions.ts`](../apps/mobile/src/storage/testSupport/deletionPositions.ts)에 있습니다.
- **연결 재사용**: 한 반복 테스트는 파일 이름마다 SQLite 연결 하나를 계속 쓰고, 실행할 때마다 앱의 데이터베이스 객체를 새로 만듭니다. 파일은 매번 되돌리고, 임시 테이블을 지웁니다. 스키마나 연결 설정이 달라졌으면 새 연결을 엽니다. 규칙은 [`keptConnections.ts`](../apps/mobile/src/storage/testSupport/keptConnections.ts)에 있습니다.
- **전체 실행**: `OROT_FULL_DELETION_SWEEP=1`이면 모든 위치를 실행합니다. `OROT_CHECK_EQUAL_FILES=1`을 함께 켜면 내용이 같은 파일의 확인도 매번 다시 실행하고, 짧은 실행이 잘못 건너뛸 위치가 있으면 실패합니다.
- **CI**: [선택 스크립트](../scripts/ci/select-deletion-sweep.mjs)가 두 스위치를 따로 정합니다.
  - 매일 실행, 수동 실행, `Release`와 저장소 변수 `OROT_FULL_DELETION_SWEEP`(빈 값이나 `false`가 아닌 값)은 둘 다 켭니다.
  - 관련 경로(`FULL_SWEEP_PATHS`)를 바꾸었거나 비교를 확인할 수 없는 PR은 모든 위치만 실행합니다. 같은 파일을 다시 확인하면 PR이 길어지기 때문입니다.
  - 같은 파일이나 같은 호출의 판정 규칙(`EQUALITY_PATHS`)을 바꾼 PR은 둘 다 켭니다. 규칙이 잘못되면 짧은 실행으로는 드러나지 않기 때문입니다.
  - 다른 PR과 `main` push는 짧게 실행합니다.

### 선택된 모바일 테스트

`Unit Test`는 모바일 테스트 전체를 다섯 작업으로 실행합니다. [실행 계획](../scripts/ci/mobile-selection-plan.mjs)이 아래 조건을 모두 확인한 PR에서만 영향받는 테스트만 기존 다섯 작업에 분배합니다. 긴 테스트는 전체 실행과 같은 고정 작업을 사용하고 나머지는 파일 이름 순서대로 가장 적은 작업에 배치합니다. 빈 작업만 건너뜁니다. 기존 선별 자격과 전체 실행으로 되돌아가는 조건은 그대로 유지합니다. 어느 경우든 `ci-mobile-plan-<run_id>-<run_attempt>` 산출물에 모든 테스트의 처리 결과(`run`, `skip`)와 이유를 남기고, 필수 검사 `Unit and component tests`는 계획과 실제 결과를 대조합니다. 각 작업 산출물은 실행·계획·시도·작업 번호와 정확한 테스트 결과를 연결합니다. 실패 작업만 재실행해도 성공한 기존 작업의 산출물을 사용하며 선택 실행은 전체 비교 자격에 포함되지 않습니다.

- **자격 기록**: `scripts/ci/mobile-selection-qualification.json`에 완료된 비교 200회 이상, 놓친 실패 0건, 수집 비용 2배 이하와 보고서 링크가 있어야 합니다. 수집 비용은 다섯 작업이 모두 성공한 실행으로만 계산합니다. 현재 기록은 [#4276 보고서](https://github.com/eunsoogi/orot/issues/4276#issuecomment-8174140111)의 비교 538회(놓친 실패 0건) 중 최신 200회를 담고, 선택 실행을 켭니다. 동일 PR의 이전 통과 결과 재사용은 #4923에서 제거했습니다. 파일이 없거나 조건에 맞지 않으면 전체를 실행합니다. 비교마다 남는 `selectorVersion`이 [현재 선택기](../scripts/ci/mobile-selector-version.mjs)와 같아야 셉니다. 선택기 파일이 바뀌면 0회부터 다시 셉니다.
- **PR 비교 증거**: 자격 기록의 `prEvidenceAnchor`에는 검토한 보고서의 선택기 버전과 실제 증거 조사 시작·관측 종료 시각을 함께 기록합니다. 선별 실행 직전과 main 감사에서 그 이후 완료된 동일 저장소 PR의 전체 테스트 비교 및 이전 실행의 재시도까지 확인합니다. 완료된 비교의 미검출은 기존 main 상태의 미검출 합집합과 개별 실행·시도 체크포인트로 유지하며, 이후 성공이나 아티팩트 만료만으로 지우지 않습니다. 증거가 없거나 확인할 수 없으면 전체 테스트를 실행합니다. 이미 검토한 기간의 메타데이터를 추가하는 것은 새 자격을 얻었다는 뜻이 아닙니다.
- **전체 실행**: fork, 기본 브랜치가 아닌 base, 실행 전체의 재시도, 비교나 지도가 없거나 오래된 경우, 지도가 설명하지 못하는 변경은 전체를 실행합니다. 변경 경로는 다른 workflow와 [공유하는 비교](code-quality.md#비교-결과-공유)로 확인합니다. 설정, 잠금 파일, 공용 준비 코드, fixture, 소스의 추가·삭제·이름 변경이 여기에 속합니다.
- **항상 실행**: 새 테스트, 바뀐 테스트, 파일을 직접 읽는 테스트와 지도에 실행 기록이 없는 테스트는 건너뛰지 않습니다.
- **수동 전환**: 저장소 변수 `OROT_FULL_MOBILE_TESTS`가 비어 있거나 `false`가 아니면 모든 PR이 전체를 실행합니다.

`main` push와 매일 17:00 UTC 실행은 항상 전체 테스트를 실행하고, 이전 `main` 지도로 예측한 테스트와 결과를 비교합니다. 예측하지 못한 실패는 커밋과 테스트 이름을 `ci-mobile-selection-health`에 기록합니다. 이후 실행이 성공해도 기록은 이어지며, 자격 기록의 `corrections`에 해당 실패와 고친 근거를 적어야 풀립니다. 최근 `main` 실행 100건의 목록에서 최신 실행부터 읽으며, 최신 통과와 모순될 수 있는 실행을 모두 읽지 못하면 전체를 실행합니다. 이 기준은 [공용 main 기록 확인](../scripts/ci/main-run-history.mjs)과 같고, 모바일 테스트를 건너뛴 실행은 통과로 세지 않습니다. 기록이 끊기거나 `main`의 모바일 테스트가 실패한 상태에서도 전체를 실행합니다. `iOS Compile`도 같은 시각에 캐시와 이전 결과 없이 컴파일합니다.

수집된 비교는 다음 명령으로 확인합니다. 이 명령은 GitHub를 읽기만 하며 선택 실행을 켜지 않습니다.

```sh
node scripts/ci/collect-mobile-qualification.mjs --since 2026-12-22T09:52:00Z
```

검토한 같은 저장소의 열린 Draft PR은 `E2E Test`의 candidate 모드를 수동으로 실행할 수 있습니다. 예를 들어 Backup 전체 상태 그룹은 다음과 같이 후보 브랜치와 그 시점의 전체 head SHA를 지정합니다.

```sh
gh workflow run e2e-test.yml --ref <candidate-branch> \
  -f mode=candidate -f candidate_pr=<pr-number> -f expected_sha=<full-head-sha> \
  -f profile=ios/backup \
  -f scenario_file=apps/mobile/ios/OrotUITests/BackupPersistenceUITests.swift \
  -f scenario_name=all
```

실행 전 PR의 base와 head를 확인하고, 선택된 프로필과 상태 그룹이 변경 영향을 모두 포함하는지 확인합니다. 선택기는 PR의 merge base부터 head까지 변경된 경로를 기존 cohort 영향 목록과 비교합니다. 선택 범위가 부족하거나 공유 영향이 불명확하면 Mac 작업 전에 실패하며, 더 넓은 검증을 별도로 실행해야 합니다. 기본 브랜치에 이미 등록된 `e2e-test.yml`을 사용하므로 후보 브랜치의 workflow 변경을 검증할 때도 새 workflow 등록을 기다릴 필요는 없습니다. 후보 코드가 실행되므로 신뢰하고 검토한 같은 저장소의 PR만 수동으로 실행합니다.

workflow나 `scripts/ci`가 비교 범위에 포함된 PR은 공유 영향이 불명확하므로 이 선택 검사에서 실패합니다. 이 경로 자체의 통과 실행을 merge 전에 검증하려면 구현 브랜치의 정확한 head를 base로 삼고, 그 위에 선택 가능한 테스트 변경만 둔 별도 Draft PR을 사용합니다. 그 PR의 head로 dispatch하며 구현 PR 자체의 변경을 테스트 전용 변경으로 취급하지 않습니다.

완료 후 정확한 run과 attempt의 `ios-candidate-selection-*` 및 `ios-focused-result-*` artifact와 실행 로그, Simulator 정리 결과를 확인합니다. 결과에는 선택한 식별자, 제품 manifest digest와 실제 runtime 관측이 포함됩니다. 선택 실행은 기록된 사례만 증명하며 Full 또는 release 증거가 아닙니다. `ios-focused.yml`은 Full E2E와 매일 도는 `Integration Test`의 Keychain authentication에도 재사용됩니다.

화면 전환 시간은 `ios/fixtures`의 `ForegroundResponsivenessUITests` 한 사례로 측정합니다. 여섯 화면을 실제 라우터로 오가며 합성 운동 200건 쓰기를 끈 실행과 켠 실행을 같은 데이터로 비교하고, 첨부한 `route-responsiveness-summary`에 실행 뒤 첫 표시, 이동, 백그라운드 복귀를 나눠 적습니다. 한 실행은 화면을 한 바퀴만 돌아 재방문은 재지 않습니다. 시간은 손을 뗀 뒤 저장된 내용을 처음 누를 수 있는 프레임까지입니다. `writer` 열이 `overlapped`인 행만 쓰기와 겹친 표본이며 `missed`는 비교에 쓰지 않습니다. 측정 결과에는 시간 합격 기준이 없습니다. 관측기는 테스트 제품에서 `OROT_TEST_ROUTE_RESPONSIVENESS=YES`로 실행할 때만 켜집니다.

PR 상태 변경과 제목·본문 수정, main push는 E2E를 시작하지 않습니다. `main`의 수동 Full 실행은 동일한 검증 graph를 실행하지만 release 증거가 되지는 않습니다. 실패·누락·취소·오래된 결과가 있으면 Full receipt 검증은 실패합니다. Release는 이 결과를 읽지 않습니다.

## Separate protected-document security integration

Use a supported Mac and an explicitly owned Simulator after the normal preflight.
Build the integration test product at the recorded source SHA with the existing
core build-for-testing command. Retain build logs, xctestrun, dependency/SDK/runtime
identity and source SHA together; a repository HEAD alone cannot authenticate an
older binary. Then run the unchanged original 20-case security inventory:

```sh
node scripts/ci/medical-document-security-validation.mjs \
  "$XCTESTRUN" "platform=iOS Simulator,id=$OWNED_SIMULATOR_UDID" \
  "$SECURITY_RESULT_BUNDLE" "$SECURITY_RESULT_JSON"
```

Use fresh output paths. The runner requires every original case to pass once;
it does not retry or convert skips to success. Tests inspect the volume of their
actual temporary root before protected-store operations. Only an explicitly
unsupported volume is skipped with a reason; unknown capability and supported
volumes failing protection remain failures. A non-success runner report means
failed or unavailable validation; inspect the retained xcresult to distinguish
unsupported skips from real failures. Never report a skipped/unrun security suite
as passed. Host capability diagnostics alone do not substitute for the target URL
probe. Hosted E2E keeps seven extraction/read cases, four picker completion cases
and actual document user journeys; its completeness does not attest this separate
security inventory. Product encryption/protection, required PR checks and branch
protection are unchanged. Real physical-device locked-state behavior is separate.
