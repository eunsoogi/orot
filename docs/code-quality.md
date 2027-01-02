# 코드 품질 검사

저장소 루트에서 의존성과 고정 도구를 설치하고 전체 검사 범위를 확인합니다.

```sh
pnpm install --frozen-lockfile
pnpm quality:setup
pnpm quality:inventory
pnpm lint
pnpm format:check
```

`pnpm format:write`는 검사 대상 파일에 고정 포매터를 적용합니다. 적용 후 변경 diff를 확인하고 `pnpm lint`와 `pnpm format:check`를 다시 실행하세요. `quality:inventory`는 검사 대상 파일, 제외 파일, 제외 사유 및 대체 검증을 출력합니다.

## 제품 코드와 테스트 중복 검사

`Code Quality`의 `duplication / Duplication report`는 제품 코드와 테스트의 새 복사를 차단합니다. PR에서는 대상 브랜치의 기준 커밋, `main` push에서는 push 직전 커밋과 비교합니다. 수동 실행, 일일 실행과 첫 push에서는 전체를 검사합니다.

| 두 파일의 조합                                | 양쪽 각각의 최소 줄 수 | 최소 토큰 수 |
| --------------------------------------------- | ---------------------: | -----------: |
| 한쪽이라도 테스트 지원 파일                   |                      8 |           70 |
| 테스트 지원 파일 없이 한쪽 이상이 테스트 파일 |                     30 |           70 |
| 제품 코드끼리                                 |                      8 |           70 |

제품 코드는 TypeScript·TSX, Swift, Objective-C(`.m`, `.mm`, `.h`)를 검사합니다. 앱 공용 `apps/mobile/test-support/`와 기능별 `apps/mobile/src/**/testSupport/`에서는 TypeScript와 JavaScript 도우미를 검사합니다. 파일 이름에 `Fixture`나 `.test`가 있어도 지원 파일로 봅니다. `apps/mobile/src/`와 `packages/`의 TypeScript·TSX 테스트는 테스트 폴더(`__tests__`, `test`, `tests`, `Tests`)와 `.test`·`.spec` 파일명으로 찾습니다.

```sh
node scripts/ci/check-duplication.mjs --base "$(git merge-base origin/main HEAD)"
node scripts/ci/check-duplication.mjs --all
```

두 명령 모두 검사 대상 전체에서 수정하지 않은 원본까지 찾습니다. `--base`는 한쪽이라도 바뀐 쌍을, `--all`은 모든 쌍을 [공용 허용 목록](duplication-baseline.md)과 대조합니다. 제품끼리 또는 지원 파일이 포함된 쌍은 토큰 지문과 경로가 같아야 합니다. 나머지 테스트 쌍은 같은 두 파일 사이의 중복 구간 수와 각 파일의 중복 줄 수가 늘지 않으면 수정할 수 있습니다. 테스트 전체의 줄 수에는 상한이 없습니다.

목록을 늘리거나 사유가 없는 예외 표식을 쓰면 실패합니다. [코드 재사용 규칙](code-reuse.md#7-자동-검사)에 목록을 줄이는 방법과 예외 표기를 설명합니다. 네이티브 테스트와 `OrotTestSupport`는 XCTest 전용 설정을, `apps/mobile/e2e/`는 기기 조작과 합성 시나리오를 반복하므로 제외합니다. 검사 범위 밖의 테스트·독립 픽스처, 원본을 따로 관리하는 외부 의존성·생성 코드·빌드 결과도 제외합니다. [설정](../.jscpd.json)의 `ignoreReasons`에 경로별 사유가 있습니다.

중복을 발견해 실패해도 `ci-duplication-<run_id>-<run_attempt>` 산출물을 확인할 수 있습니다. `jscpd-report.json`은 전체 쌍의 양쪽 파일·행 범위, 적용 기준과 지문을, `scope.json`은 판정 범위의 경로·행과 위반 사유를 담습니다. 로컬 기본 출력 위치는 `artifacts/duplication/`입니다.

## 언어별 도구

| 파일                         | 린트 또는 정적 검사                                                                                                                              | 포맷                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| JavaScript, TypeScript       | ESLint (루트 `package.json` 고정 버전). 앱·패키지는 기존 React Native 규칙을 사용하고, 나머지 스크립트는 `eslint:recommended` 규칙을 사용합니다. | Prettier (루트 `package.json` 고정 버전)                           |
| Swift                        | SwiftFormat 0.62.1의 lint 모드                                                                                                                   | SwiftFormat 0.62.1                                                 |
| Objective-C, C, C++          | `clang-format --dry-run --Werror`; Objective-C·Swift 컴파일 검사는 필수 `iOS app compile`에서 수행합니다.                                        | LLVM clang-format 21.1.8                                           |
| Shell                        | ShellCheck 0.11.0                                                                                                                                | shfmt 3.13.1, 들여쓰기 2칸                                         |
| Ruby, Gemfile                | RuboCop (`scripts/quality/Gemfile.lock` 고정 버전) `Lint` 규칙                                                                                   | RuboCop (`scripts/quality/Gemfile.lock` 고정 버전) `Layout` 규칙   |
| GitHub Actions YAML          | actionlint 1.7.12; YAML 파싱은 Prettier로 확인합니다.                                                                                            | Prettier (루트 `package.json` 고정 버전)                           |
| JSON, XML, plist, Properties | Prettier 파서로 문법을 확인합니다.                                                                                                               | Prettier (루트 `package.json` 고정 버전)와 XML·Properties 플러그인 |

SwiftFormat, ShellCheck, shfmt, actionlint와 clang-format은 공식 릴리스 아카이브의 SHA-256을 `scripts/quality/tool-versions.json`에 고정합니다. Prettier, ESLint와 플러그인은 `pnpm-lock.yaml`, RuboCop은 `scripts/quality/Gemfile.lock`으로 고정합니다. 품질 도구 설치는 Linux x64와 macOS ARM64 자산을 지원하며, 각 아카이브는 설치 전에 고정 SHA-256과 버전을 검사합니다. LLVM clang-format 아카이브는 전체 SDK 대신 실행 파일과 Linux 실행에 필요한 공유 라이브러리만 추출합니다. Linux CI는 핀 버전과 아카이브 해시로 도구 캐시를 재사용합니다.

현재 고정된 actionlint는 GitHub Actions의 `concurrency.queue`와 `steps[*].background` 키를 아직 인식하지 못합니다. `scripts/quality/lint.mjs`는 각 키를 사용하는 workflow에서만 그 키의 진단 하나를 억제하고, 모든 workflow에 나머지 actionlint 검사를 계속 적용합니다.

## 플랫폼별 검사

`quality:inventory`는 모든 유지 관리 파일을 출력하고 각 언어 표면의 실행 플랫폼을 표시합니다. 모든 표면은 Linux에서 실행하며 Objective-C, C, C++ 표면도 LLVM clang-format 21.1.8로 Linux x64에서 검사합니다. 새 코드 표면은 정책에 실행 플랫폼을 지정해야 하며, 미지정 표면은 실패합니다. macOS에서 기본 명령을 실행하면 같은 전체 인벤토리를 macOS ARM64 도구 자산으로 확인합니다. iOS 컴파일과 Simulator 검증은 계속 Xcode 기반 필수 작업에서 실행합니다.

Linux CI와 같은 범위를 별도로 실행할 때는 다음과 같이 지정합니다. `all`이 기본값이며 Linux와 macOS 개발 환경에서 전체 인벤토리를 검사합니다.

```sh
pnpm quality:setup -- --platform linux
pnpm lint -- --platform linux
pnpm format:check -- --platform linux

pnpm quality:setup
pnpm lint
pnpm format:check
```

## 파일 선택과 제외

검사기는 Git이 추적하는 파일과 아직 추적하지 않는 일반 파일을 열거합니다. 지원되는 코드 확장자는 자동으로 검사 대상이 되고, 알 수 없는 파일 형식·설정은 실패합니다. TypeScript 파일은 기존 ESLint 설정이 있는 `apps/mobile/` 또는 `packages/` 아래에 있어야 합니다. 코드 심볼릭 링크는 체크아웃 바깥 경로를 포매터가 수정하지 못하도록 거부합니다.

품질 정책은 [`surface-policy.json`](../scripts/quality/surface-policy.json)에 있습니다. 잠금 파일, Xcode 직렬화 메타데이터, 바이너리 자산과 기타 비코드 파일은 정확한 경로나 확장자로 분류하고 대체 검증을 함께 기록합니다. 추적된 `.env`는 경로로만 제외하며 검사기는 내용을 읽지 않습니다. Markdown 문서는 코드 품질 검사 범위가 아닙니다.

CI 명령 래퍼가 생성하는 `artifacts/quality/*.log`만 로그 산출물로 분류합니다. 같은 경로 아래의 다른 확장자는 파일 형식에 따라 검사되거나 미지원 파일로 실패합니다.

Code Quality (code-quality.yml), Unit Test (unit-test.yml), Policy Check (policy-check.yml) workflow는 pull request의 opened, synchronize, reopened 이벤트와 main push, 수동 dispatch에서 실행됩니다. Code Quality와 Policy Check는 매일 17:30 UTC에도 전체 범위로 실행됩니다. E2E Test (e2e-test.yml)는 사람이 workflow_dispatch로 시작할 때만 실행됩니다. 화면을 조작하지 않는 native 통합 테스트는 [Integration Test](development.md#pr-검사와-full-e2e)가 매일 실행합니다. main에서 complete Full selection이 확인될 때만 전체 Mac 검증 graph를 시작하며 pull request와 main push는 E2E를 시작하지 않습니다. Code Quality는 중복 검사에 재사용 워크플로를 호출하고, E2E는 재사용 iOS 워크플로를 호출합니다. 필수 check 이름은 release readiness 목록과 인증된 branch protection에서 확인합니다. Code Quality는 Maintained file inventory, 열 개의 Lint surface check, Source LOC policy, Format check, `duplication / Duplication report`를 각각 실행합니다. 각 lint leaf는 전체 inventory를 확인한 뒤 선택된 표면만 검사하고, 일부는 [변경된 파일만](#변경-범위-선택) 검사합니다. 현재 파일이 없는 표면도 안정된 no-op check 이름을 유지합니다. Source LOC는 pull request에서 target base, main push에서 event before SHA와 비교하며 수동 dispatch와 일일 실행에서는 전체 추적 파일을 검사합니다.

`Unit Test`는 `TypeScript typecheck`와 `Unit and component tests`를 실행하고, `Policy Check`는 추적된 로컬 모델 파일을 거부하고 `scripts/ci/tests/`의 앱 기능 테스트를 실행합니다. `iOS Compile` (ios-compile.yml)도 같은 이벤트에서 실행되며 `OrotMobile` app target의 모든 Swift·Objective-C 소스를 고정된 Xcode와 iOS SDK로 컴파일합니다(Release, `generic/platform=iOS`, 서명·Simulator·테스트·JavaScript bundle·모델 payload 없음). Mac runner는 재사용 근거가 없는 main push, 수동 dispatch, 비교를 완료할 수 없는 경우, 그리고 pull request가 아래 iOS 빌드 입력을 수정·삭제·이름 변경했고 아래 재사용 근거가 없을 때만 할당합니다. 이름 변경은 이전 경로와 새 경로를 모두 확인합니다. 선택 규칙은 [ios-compile-selection.mjs](../scripts/ci/ios-compile-selection.mjs)와 [ios-compile-inputs.mjs](../scripts/ci/ios-compile-inputs.mjs)에 있습니다. 그 밖의 pull request는 Ubuntu에서 같은 `iOS app compile` 이름을 통과로 보고합니다. 선택이 완료되지 않았거나 선택된 compile이 cancel·timeout·미할당으로 끝나면 `iOS app compile`은 실패하고, 다시 실행해 compile이 성공할 때까지 통과하지 않습니다. 설치할 의존성과 포매터·린터는 기존 lockfile 및 도구 버전 해시로 검증합니다. 각 leaf는 실패 로그와 실행 결과를 별도 artifact로 보관합니다.

main push의 첫 시도에서는 저장소 변수 `IOS_COMPILE_REUSE`가 꺼져 있지 않은 한 Ubuntu에서 실제 iOS 컴파일 입력과 고정 도구·빌드 설정(`27B52-24B8118-arm64`, Release, `generic/platform=iOS`, 서명 없음)의 버전 지문을 계산해 이전 성공을 재사용합니다. 재사용을 즉시 끄려면 저장소 변수 `IOS_COMPILE_REUSE`를 `false`(또는 `0`, `off`, `disabled`)로 설정하고, 일회성 강제 빌드는 `workflow_dispatch`로 실행하세요. 알 수 없거나 일치하지 않는 변수 값은 안전하게 실빌드로 전환됩니다. 최근 24시간 안에 같은 `main` 선행 계보에서 최대 50개 커밋까지 확인하며, `push` 또는 `workflow_dispatch`의 실제 Mac 컴파일(`Compile OrotMobile for iOS`) 성공과 필수 단계·`iOS app compile` 통과를 재조회해 건너뛴 실행의 연쇄 재사용·포크·실패를 배제합니다. 비교나 조회가 실패하거나 실패한 선행 실행이 있으면 Mac을 할당합니다. 릴리스 후보는 재사용으로 건너뛴 결과를 인정하지 않고 해당 커밋의 실제 `Compile OrotMobile for iOS` 성공을 요구합니다.

같은 pull request 안에서도 컴파일 입력이 정확히 같으면 Mac을 다시 요청하지 않습니다([ios-compile-pull-request.mjs](../scripts/ci/ios-compile-pull-request.mjs)).

- **비교 대상**은 head가 아니라 GitHub가 체크아웃한 병합 커밋의 지문입니다. Mac을 요청하기 전에 선택 작업이 pull request 번호와 지문을 단계 이름으로 남기고, Mac 작업은 컴파일한 체크아웃의 지문을 다시 계산해 두 값이 같을 때만 증거 단계를 남깁니다. 이 단계가 없는 컴파일은 증거가 아닙니다.
- **이미 끝난 컴파일**은 최근 24시간 안에 같은 pull request가 같은 입력으로 요청한 가장 최근 컴파일이 실제 Mac에서 성공했을 때만 인정합니다. 더 최근의 실패나 취소를 건너뛰어 오래된 성공을 찾지 않습니다.
- **대기·실행 중인 컴파일**은 취소하지 않습니다. 새 커밋의 선택 작업이 그 Mac 작업이 끝날 때까지 최대 120분 기다렸다가 성공을 확인한 뒤 통과합니다. 실패·취소·시간 초과·Mac 미배정이면 새 커밋이 직접 컴파일합니다. 기다리는 동안 Ubuntu runner 하나를 사용합니다.
- **입력이 다른 push**는 선택이 끝난 뒤 이전 컴파일을 취소합니다. Mac이 필요 없는 push도 끝나지 않은 이전 실행이 있으면 같은 방법으로 취소합니다.
- **항상 컴파일하는 경우**는 포크, 다른 pull request나 workflow의 증거, 없거나 만료되거나 형식이 틀린 증거, 조회 실패, 불완전한 변경 비교, 실행의 재시도입니다. 재사용한 결과는 다음 재사용의 증거가 되지 않습니다.
- **기록**: 인정한 커밋·실행·시도 번호는 선택 작업 로그, 실행 요약, `iOS app compile` 로그의 `accepted_compile`에 남습니다.
- **끄기**: main과 같은 저장소 변수 `IOS_COMPILE_REUSE`를 `false`로 설정하면 pull request도 항상 직접 컴파일합니다. 한 커밋만 다시 컴파일하려면 그 실행의 모든 작업을 재실행합니다.

GitHub가 Mac을 배정하지 못해 한 단계도 시작하지 않은 `Compile OrotMobile for iOS`, `Swift host regressions`와 `Integration Test`의 작업은 [rerun-unassigned-mac-jobs.yml](../.github/workflows/rerun-unassigned-mac-jobs.yml)이 다시 요청합니다.

- **횟수**는 첫 시도와 직접 한 재실행을 합쳐 최대 네 번입니다. 네 번째에도 배정되지 않으면 검사는 실패로 남고, 그 뒤에는 직접 재실행합니다. 근거는 [측정 기록](ci-performance.md#jobs-that-got-no-hosted-mac-4709)에 있습니다.
- **대상**은 GitHub의 미배정 표시가 있는 작업과 그 결과를 기다리는 작업입니다. 결론이 `cancelled`이든 `failure`이든 이 표시로만 구분합니다. 실패·시간 초과·취소된 작업과 이미 통과한 작업은 다시 실행하지 않습니다.
- **제외**하는 실행은 포크, 새 커밋이나 더 새로운 실행이 있는 pull request, 닫힌 pull request입니다. 오래된 실행을 다시 시작하면 새 커밋의 검사가 취소되기 때문입니다.
- **E2E Test**는 대상이 아닙니다. 화면 테스트는 사람만 시작하고 다시 실행합니다.
- **Integration Test**는 매일 실행과 수동 실행이 모두 대상이며, 실행을 시작한 커밋을 그대로 씁니다. `main`이 아닌 브랜치의 수동 실행은 열린 pull request 하나의 최신 커밋일 때만 다시 요청합니다. 같은 커밋의 다른 수동 실행은 서로 취소하지 않으므로 막지 않습니다.
- **여러 작업**이 함께 배정받지 못한 `Integration Test`는 다른 실패가 없으면 한 번에 다시 요청합니다. 실패나 시간 초과가 섞이면 배정받지 못한 작업만 시도마다 하나씩 요청합니다. GitHub의 묶음 재실행은 실제로 실패한 작업까지 다시 돌리기 때문입니다. 사람이나 새 실행이 멈췄거나 이유를 알 수 없는 작업이 섞이면 아무것도 다시 요청하지 않습니다.
- **권한**은 이 workflow의 작업 하나에만 `actions: write`를 주며, 기본 브랜치의 코드만 실행합니다.

`iOS app compile`의 빌드 입력과 근거는 다음과 같습니다.

| 입력                                                                                                                                                                                                       | 근거                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile/ios/**`                                                                                                                                                                                       | app target 소스, Xcode project, 헤더, 리소스, `.xcode.env`. `project.pbxproj`가 테스트 타깃 하나(`OrotUITests` 또는 `OrotIntegrationTests`)만 컴파일한다고 증명하는 Swift·Objective-C 소스만 제외합니다. 두 타깃이 함께 쓰는 `OrotTestSupport`, 프로젝트에 없는 파일, 폴더 참조, 앱 코드가 `#include`하는 소스는 입력입니다. project나 `OrotMobile` scheme을 읽지 못하면 아무것도 제외하지 않습니다                                                                                                            |
| 위치와 관계없는 `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `Package.swift`, `Package.resolved`, `Gemfile`, `Gemfile.lock`, `*.podspec`, `.npmrc`, `.nvmrc`, `.node-version`, `.ruby-version` | pnpm 설치, workspace 패키지(`packages/*/package.json` 포함), SwiftPM 해석과 도구 버전을 바꿉니다                                                                                                                                                                                                                                                                                                                                                                                                               |
| 위치와 관계없는 `react-native.config.{js,cjs,mjs,ts}`, `.pnpmfile.*`, `app.config.*`, `expo-module.config.json`                                                                                            | React Native CLI와 공식 SwiftPM autolinking, pnpm install hook, Expo식 module autolinking이 읽는 설정입니다. 앱, 저장소 루트, workspace 패키지 어디에 있어도 포함합니다                                                                                                                                                                                                                                                                                                                                        |
| `apps/mobile/` 최상위의 그 밖의 파일                                                                                                                                                                       | `App.tsx`, `index.js`, `jest.config.js`, `tsconfig.json`, `.eslintrc.js`, `.prettierrc.js`, `.gitignore`, `.watchmanconfig`는 Jest·ESLint·Prettier·TypeScript·생략된 Metro bundle만 읽으므로 제외합니다. `babel.config.js`, `metro.config.js`와 새 최상위 파일처럼 판단이 확실하지 않은 파일은 Mac을 할당합니다                                                                                                                                                                                                |
| `vendor/**`                                                                                                                                                                                                | patch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Xcode project의 `XCLocalSwiftPackageReference`가 연결한 `Sources/**`(예: `packages/provider-openai/Sources/**`)                                                                                            | 앱 target이 링크하는 로컬 Swift package의 실제 소스와 리소스. 패키지 JS 소스와 Swift 테스트 폴더는 제외합니다                                                                                                                                                                                                                                                                                                                                                                                                  |
| `scripts/ci/**`, `.github/actions/**`, `scripts/nutrition-reference/**`, `.github/workflows/ios-compile.yml`, `apps/mobile/app.json`                                                                       | 공식 SwiftPM 준비, compile 명령, app script phase 실행 코드. `scripts/ci/`에서는 [mac-check-exclusions.mjs](../scripts/ci/mac-check-exclusions.mjs)에 적은 `tests/`, `mobile-direct-reader-inventory.mjs`만 제외합니다. 새 파일과 판단하지 않은 파일은 항상 입력입니다. 제외를 추가할 때는 Mac 검사 도구가 그 파일을 쓰지 않는다는 근거를 함께 남깁니다                                                                                                                                                        |
| app target script phase의 `inputPaths`와 그 script가 실행하는 module의 import closure                                                                                                                      | Xcode project에서 읽어 계산합니다. shell script가 지정한 Node script, 실행되는 module이 import하는 module을 깊이 제한 없이 따라갑니다. Node가 직접 import하는 TypeScript(예: `apps/mobile/src/nutritionReference/foodSearchName.ts`와 그 하위 import)도 실행 module로 봅니다. script가 경로로 지정해 읽는 파일은 입력으로 넣고, 설명자 검사처럼 sandbox에서 명시한 require만 허용하는 데이터용 TypeScript는 그 파일만 넣습니다. 삭제나 이름 변경으로 없어진 import 대상도 importer가 쓴 경로로 입력에 남습니다 |
| `codegenConfig.jsSrcsDir`의 `Native*`·`*NativeComponent` spec                                                                                                                                              | 공식 SwiftPM 준비 중 React Native Codegen이 Objective-C++로 변환합니다                                                                                                                                                                                                                                                                                                                                                                                                                                         |

main push와 pull request의 지문도 같은 입력 정의를 사용하므로 판정이 어긋나지 않습니다. 입력 정의를 바꾸면 `FINGERPRINT_VERSION`을 올립니다.

app의 다른 TypeScript, 테스트, 문서는 native 컴파일 결과를 바꾸지 않으므로 Mac을 할당하지 않습니다. JavaScript bundle은 이 검사에서 만들지 않습니다.

현재 전체 native 검증 graph의 workflow, reusable iOS build·execution workflow, cohort selector와 result validator가 실제 선택·실행·완료 규칙의 source of truth입니다. 각 cohort가 사용하는 제품, 실패와 미실행 기록, 최종 receipt 조건은 해당 구현을 따릅니다. 로컬 실행 절차는 [개발 안내](development.md), release acceptance는 [release 검증 안내](releasing.md)를 참고하세요.

전체 inventory와 cohort 배정은 [ios-test-inventory.mjs](../scripts/ci/ios-test-inventory.mjs), [ios-test-cohorts.mjs](../scripts/ci/ios-test-cohorts.mjs), [ios-test-execution-plan.mjs](../scripts/ci/ios-test-execution-plan.mjs)에 있습니다. 여러 profile의 합계를 더하면 같은 사례를 중복 계산할 수 있으므로 full plan에서 실제 선택되거나 실행된 사례의 수로 해석하지 마세요. 보호된 Keychain authentication은 별도 suite와 receipt에 남습니다. Release acceptance는 [release 검증 안내](releasing.md)가 정의합니다.

Release readiness의 정확한 check 이름은 `scripts/release/ci-required-jobs.mjs`의 `REQUIRED_CI_JOBS` 목록에 고정합니다. 품질 14개, `TypeScript typecheck`, `Unit and component tests`, `CI, release, and quality gate tests`, `iOS app compile`을 합쳐 총 18개입니다. E2E와 Integration Test의 `Validate /` 상태는 이 목록과 PR 보호 check에 포함되지 않습니다. 이 목록은 저장소 보호 설정이 이미 변경됐다는 증거가 아닙니다. 머지 직전에 hosted CI의 실제 검사 이름과 인증된 보호 설정을 대조합니다. 기존 17개 검사와 GitHub Actions 앱 연결, 최신 브랜치 요구 설정을 유지한 채 같은 변경 창에서 `duplication / Duplication report`를 추가하고 18개를 다시 확인합니다.

## 변경 범위 선택

pull request의 `Format check`, `Lint / JavaScript`, `Lint / TypeScript`, `Lint / Swift`, `Lint / Objective-C`는 결과가 전체 실행과 같다고 확인할 수 있을 때만 변경의 영향을 받는 범위로 줄입니다. 판정은 [check-scope.mjs](../scripts/ci/check-scope.mjs)가 하며 작업 요약에 검사별 범위와 이유를 남깁니다.

### 비교 결과 공유

`Code Quality`, `Unit Test`, `iOS Compile`은 이벤트, 기준 커밋, head 커밋이 같으면 하나의 변경 경로 기록을 공유합니다. 먼저 계산한 작업이 [change-record](../.github/actions/change-record/action.yml)로 기록을 올리고 나머지는 이를 읽습니다. 동시에 시작해 기록이 아직 없으면 직접 계산합니다. 새 커밋, rebase와 기준 변경은 다른 기록을 사용합니다. 기록이 없거나 손상되거나 다른 비교의 것이면 다시 계산하고, 계산할 수 없는 작업은 전체를 검사합니다. 줄 수와 중복 검사는 파일 내용과 복사본까지 비교하므로 각자의 diff를 유지합니다.

### 전체를 실행하는 조건

- main push, 일일 실행, 수동 dispatch
- 기준 브랜치가 기본 브랜치가 아닌 stacked pull request
- 비교 실패, 잘린 diff, 변경 경로가 없는 비교
- `apps/`, `packages/`, `docs/`, 최상위 Markdown 밖의 변경. CI·품질 스크립트, workflow, 도구 버전과 최상위 설정이 여기에 속합니다.
- 위 디렉터리 안에서도 `package.json`, 잠금 파일, `tsconfig*`, `jest.config*`, 점으로 시작하는 설정, 로컬 ESLint 규칙의 변경
- main에서 해당 검사의 최신 결과가 실패·취소이거나, 최신 통과 뒤의 실행을 모두 확인하지 못한 경우

main에서 실패가 나오면 그 검사만 이후 모든 pull request에서 전체 실행으로 돌아갑니다. 실패한 커밋을 포함한 main 커밋이 통과해야 다시 줄입니다. 검사를 건너뛴 실행은 통과로 세지 않습니다.

[main-run-history.mjs](../scripts/ci/main-run-history.mjs)는 main의 최근 실행 100건을 한 번에 조회하고, 최신 실행부터 검사마다 결과가 나올 때까지 작업 기록을 읽습니다. 통과보다 늦게 끝난 이전 실행, 끝나지 않은 실행과 통과한 커밋에 들어 있지 않은 커밋의 실행도 읽습니다. 한 번의 판정에서 최대 40건을 읽으며, 그 안에 확인하지 못한 검사는 전체 실행합니다. 목록이 잘리거나 순서가 어긋나거나 조회가 실패해도 같습니다. 이때 작업 요약의 이유는 `recovery-check-unavailable`과 원인을 함께 표시합니다. `Swift host regressions`의 복귀 판정도 같은 규칙을 쓰며, 세 workflow의 실행을 한 목록으로 합쳐 읽습니다. 이 판정에는 API 요청이 최대 43회 필요합니다.

알려진 한계가 하나 있습니다. workflow마다 최신 100건보다 오래된 main 실행을 다시 실행하면 그 결과는 목록에 나타나지 않으므로, 그 재실행이 실패해도 판정에 반영되지 않습니다.

모든 검사를 즉시 되돌리려면 저장소 변수 `OROT_FULL_QUALITY_CHECKS`를 `true`로 설정합니다. 비어 있거나 `false`인 값만 범위 선택을 허용합니다.

### 줄이지 않는 검사

| 검사                                                             | 이유                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------- |
| Maintained file inventory, Source LOC policy, Duplication report | 저장소 전체의 분류, 줄 수와 중복을 보장합니다.                  |
| Lint / Shell                                                     | ShellCheck가 함께 지정된 `source` 대상까지 읽습니다.            |
| Lint / YAML                                                      | actionlint가 호출된 workflow와 로컬 action의 입력을 대조합니다. |
| Lint / Ruby, JSON, XML, Properties                               | 파일이 적어 작업 시간이 대부분 도구 준비에 쓰입니다.            |

ESLint는 파일마다 독립적인 규칙만 사용합니다. import, 타입이나 다른 파일을 읽는 규칙을 추가하려면 영향받는 의존 파일까지 범위를 넓히거나 해당 표면을 전체 실행으로 되돌려야 합니다.

### 사용자에게 보이는 기능과 코드 크기

삭제 작업이 화면 기능을 함께 없애거나, 지운 만큼 다른 코드가 늘어나는 것을 막는 검사입니다. 기존 필수 검사 안에서 실행하며 검사 이름은 그대로입니다.

- [사용자 기능 목록](user-features.md): 화면, 화면에서 할 수 있는 동작, 문구 키와 이를 보여 주는 테스트를 적습니다. 정책 검사는 목록을 소스와 비교합니다. `Unit and component tests`는 모바일 테스트가 실제로 화면에 그린 내용을 기록해, 목록에 있던 항목이 사라지면 실패합니다. 새 동작은 알리기만 하고 실패시키지 않습니다. PR은 자기가 만든 불일치로만 실패하고 `main`에 이미 있던 불일치는 경고로 봅니다. `main` 실행과 #4907 단계 PR은 모든 불일치에 실패합니다. 목록에서 항목을 지우거나 테스트를 `none`으로 바꾸려면 아래 기록 파일에 이슈와 이유를 적습니다.
- [코드 크기 한도](code-size-budgets.md): 영역마다 빈 줄과 주석을 뺀 줄 수의 상한을 적습니다. PR은 자기가 더한 줄로만 판정합니다. 상한을 넘으면 `docs/code-size-changes/`에 기록 파일을 하나 추가해 이슈 번호와 이유를 적고, 상한을 실제로 넘은 줄 수만큼만 올릴 수 있습니다. 상한에 맞추려고 테스트를 지우거나 약하게 만들지 않습니다.

기록은 `scripts/jest/user-feature-*.cjs`가 하며 `OROT_USER_FEATURE_DIR`가 있을 때만 켜집니다. 카탈로그 문구, 테스트 식별자, 컴포넌트와 속성의 이름만 저장하고 테스트 데이터의 문장은 저장하지 않습니다.

## CI workflow 경계

Code Quality, Unit Test, Policy Check, iOS Compile workflow는 workflow-level path filter 없이 필수 check를 만듭니다. 중복 검사는 매번 실행하고, 나머지는 각 workflow의 changed-path selector가 적용할 작업을 선택합니다. 정확한 경로 판정과 실패 시 선택 범위는 selector와 각 workflow 구현을 따릅니다. Policy Check는 매번 전체를 실행합니다. Markdown은 코드 formatting과 lint inventory에 포함되지 않습니다.

E2E Test workflow는 사람이 workflow_dispatch로만 시작합니다. 화면 테스트 결과는 개발 자료이며 머지 조건이 아닙니다. main에서 complete Full 선택이 확인될 때만 Mac 검증 graph를 시작합니다. E2E의 Validate 상태와 artifact는 해당 workflow에서 선택해 실행한 내용을 나타내며 필수 PR check나 별도 release gate를 대신하지 않습니다. 정확한 inventory, cohort 선택, 결과 판정은 위의 구현 링크와 [TEST.md](../TEST.md)를 따릅니다.
