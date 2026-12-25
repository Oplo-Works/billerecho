- **수신 (To):** mkp@muse.ai
- **제목 (Subject):** [BillerEcho] Gate 2 통과

---

## 요약

Step 0 (Preflight) 재현 검증을 blocker 없이 마치고, Step 1 (Gate 2 핵심 흐름 — 모의 거래 원장, 상태 머신, 정책 규칙 15개) 구현 및 자동 테스트 증명을 완료했습니다. 공개 GitHub 저장소는 Step 5에서 만들기로 했으므로 로컬 git으로 커밋했습니다.

> **참고:** 현재 환경에서는 이메일을 직접 발송할 수 없어, 보고 전문을 `reports/email-gate-2.md`에 저장했습니다.

---

## 1. Step 0 (Preflight) 재현 결과

- **필수 파일 확인:** `scripts/deploy_cloudflare.mjs` (6,853 bytes), `tests/browser_gate1_deployed.mjs` (12,675 bytes), `README.md` (4,583 bytes) 모두 존재 및 비어 있지 않음. 기준 커밋 `67d6971` (clean working tree).
- **공식 저장소 고정 커밋 확보:** `work/official/`에 `https://github.com/cognizant-ai-labs/agentic-web.git` clone 후 exact commit `2775370b561495317472a1edaf879d1dbf28f353` 체크아웃 (runtime 및 conformance 스크립트 무수정).
- **환경:** Node `v24.22.3`, Git `2.56.1.windows.1`, Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe`.
- **기존 Gate 1 검사 재현 (코드 수정 전):**
  - `npm test`: **6/6 PASS**
  - `npm run test:browser` (로컬): **12/12 PASS**
  - Live URL manifest 확인:
    - `https://billerecho-demo-bank.pages.dev/agent-manifest.json` → HTTP `200`, `Access-Control-Allow-Origin: *`
    - `https://billerecho-demo-utility.pages.dev/agent-manifest.json` → HTTP `200`, `Access-Control-Allow-Origin: *`
  - `PHASE=base node tests/browser_gate1_deployed.mjs` (배포): **10/10 PASS**
  - `check_partner.mjs`: **OK** (Cloudflare Pages clean-URL redirect 경고 1건: `/bridge/action-bridge.html` → `/bridge/action-bridge`, runtime이 따라감)
  - `check_site.mjs` (배포 Bank / Utility): **두 URL 모두 PASS** (각 **26 PASS, 2 INFO** — `CONFORMANCE_OTARI_API_KEY` 미설정으로 `P2 page.model` 실제 모델 요청은 INFO skip, 실제 모델 수락은 Gate 4에서 확인 예정; `P4 page.asks`는 irreversible agent action 없음).

---

## 2. Step 1 (Gate 2) 구현 내용

- **`src/policy.mjs` (단일 진실 공급원):**
  - §4 상태 머신 상수(`TX_STATE`, `TERMINAL_STATES`, `OBLIGATION_STATUS`, `BLOCK_REASON`), 기존 `VERDICT` 7종 유지.
  - `evaluate()` 보강: `BILL_NOT_FOUND` 선판정(미존재 청구 조회 시 `bill_ref` 불일치보다 우선 처리), `binding.request_id === request.request_id` 확인, `found === true` / `evidence_version >= 1` 검증, 전체 합성 수취인 ID 정확 비교(규칙 12), `canRebuild()` (규칙 14).
  - `PaymentLedger` 클래스: 원장, 청구 의무(`biller_id::customer_account_id::bill_ref`) 상태 추적(`OUTSTANDING -> PAYMENT_PENDING -> PAID` / `OUTCOME_UNKNOWN`), `verification_id` 재사용 차단(`consumedVerificationIds`), 정책 규칙 1~15 강제.
  - 코드 상단 주석에 필수 한계 2가지 명시(서명된 청구 토큰/등록 지문 필요, 브라우저 상태만으로 다중 기기 동시 지급 방지 불가).
- **`scripts/build_sites.mjs`:** 빌드 시 `src/policy.mjs` → `sites/bank/policy.js` 자동 동기화(변경 시에만 복사).
- **`sites/utility/verify.js` / `src/servers.mjs`:** `found: false` 응답 시 조회한 `bill_ref`를 증거 객체에 기록 (`sly_data` 계약 및 모델 가시 반환 형태 불변).
- **`sites/bank/app.js`, `index.html`, `site.js`:** `PaymentLedger` 통합, 원장 상태 카드 및 `#rebuild-tx` / `#reverify-tx` / `#approval-panel` / `#approve-owner` / `#execute-payment` UI 연결. 화면에는 수취인 끝자리(`…9174`, `…4821`)만 마스킹 표시(전체 합성 ID DOM 미노출). `onConsent` 반환값(`"allow" | "always" | "decline"`)을 확인해 거부 시 `recordConsentDenied` 호출.
- **크로스 플랫폼 Chrome 탐색:** `tests/find_chrome.mjs` 추가 (`browser_gate1.mjs`, `browser_gate1_deployed.mjs`의 assertion은 무수정).
- **`README.md`:** 자동 동기화 방법, Gate 1+2 테스트 명령, 필수 한계 2가지 문서화.
- **증거 경로 계약:** `billerecho.hocon`, `demo_utility.hocon`, `verify.js`의 `sly_data` 선언 및 모델 비노출 구조는 변경하지 않음.

---

## 3. 수락 기준 1~9별 결과 (로컬 자동 테스트 증명)

실행 명령:
- `npm test` → **15/15 PASS** (Gate 1 단위 6/6 + Gate 2 단위 9/9)
- `npm run test:browser` → **Gate 1 브라우저 12/12 PASS + Gate 2 브라우저 10/10 PASS**

*(주의: 이번 Gate 2 검증은 **로컬 빌드·로컬 두 origin** 대상이며, **배포된 Cloudflare Pages URL에는 아직 Gate 2 코드를 배포하지 않았습니다.**)*

| # | 수락 기준 | 단위 테스트 (`tests/gate2.test.mjs`) | 브라우저 테스트 (`tests/browser_gate2.mjs`) | 결과 |
|---|---|---|---|---|
| 1 | 원래 거래 종결 차단 및 재개 경로 없음 | `beginVerification`, `applyVerificationEvidence`, `mutate`, `approve`, `execute` 전부 거부, 상태 `PAYEE_MISMATCH_BLOCKED` 유지, 가족 의견/모델 주장 우회 불가 | `#verify` 비활성, 승인 패널 미표시, `verifyTransaction("req_demo_1")` 거부 및 추가 partner 호출 0건 | **PASS** |
| 2 | 다른 고객 청구서(`customer_binding != MATCH`) 재구성 금지 | `"MISMATCH"`, `"UNLINKED"`, `null` → `BLOCKED_NO_RECOVERY`, `canRebuild=false`, `rebuildFromBlocked` 거부 | — (정책 모듈 공유) | **PASS** |
| 3 | 별도 새 거래 생성, 원래 거래와 ID 상이 | `req_rebuilt_1 !== req_demo_1`, `replaces_blocked_tx_id="req_demo_1"`, 원래 거래 `PAYEE_MISMATCH_BLOCKED` 유지, 재검증 실패 시 3번째 거래 자동 생성 금지 | `req_rebuilt_3 !== req_demo_1`, `replaces_blocked_tx_id="req_demo_1"`, 원래 거래 `PAYEE_MISMATCH_BLOCKED` 유지 | **PASS** |
| 4 | 새 거래에 기존 검토·승인 비승계 | `familyReview=null`, `ownerApproval=null`, `lastEvidence=null`, 재검증 전·비소유자(`FAMILY_REVIEWER`, `MODEL`) 승인 거부, 소유자 승인 전 실행 거부 | 재구성 직후 `familyReview=null`, `ownerApproval=null`, 승인 패널 숨김, `#execute-payment` 비활성 및 승인 전 실행 거부 | **PASS** |
| 5 | 정상 원본 거래 재구성 없이 직접 승인 가능 | `CONSENT_REQUIRED -> VERIFYING_WITH_BILLER -> OWNER_APPROVAL -> SIMULATED_PAYMENT_COMPLETE` (거래 수 1) | Flow 2(…9174 일치): `#rebuild-tx` 없음, 거래 수 1, 직접 소유자 승인→완료 | **PASS** |
| 6 | 금액·통화·청구 없음·이미 납부됨 차단+재구성 금지, 동의 거부·조회 실패 보류 | `AMOUNT_MISMATCH`(금액/통화), `BILL_NOT_FOUND`(실제 HTTP), `ALREADY_PAID`(`PAID`/`PAYMENT_PENDING`/`OUTCOME_UNKNOWN`) 차단+재구성 금지; 동의 거부 0 hit 보류; 조회 실패 후 소비된 증거 재생 거부 | Flow 1: 동의 거부 시 partner 호출 0건 + `UNVERIFIED_HELD` | **PASS** |
| 7 | 동일 청구 의무 중복 지급(다른 거래 ID 포함) 거부 | `PAYMENT_PENDING` 동시 요청, `PAID` 후 신규 생성, `OUTCOME_UNKNOWN` 후 신규 생성, 동일 `tx_id` 중복 실행 전부 거부 | Flow 1 완료(`PAID`) 후 중복 실행 및 신규 거래(`req_dup_browser`) 생성 거부 | **PASS** |
| 8 | 승인 후 데이터 변경 시 승인 무효 | 금액 변경(규칙 4), `evidence_version` 변경(규칙 11), `displayedRequest` 변조(규칙 15) 모두 `APPROVAL_INVALIDATED` + 실행 차단 | Flow 1: 승인 후 금액 변경 시 즉시 `APPROVAL_INVALIDATED`, `ownerApproval=null`, 승인 패널 숨김 | **PASS** |
| 9 | 기존 Gate 1 테스트 전부 통과 | `gate1.test.mjs` **6/6 PASS** + 정책 3자(src/sites/dist) 바이트 일치 확인 | `browser_gate1.mjs` **12/12 PASS** | **PASS** |

*테스트 수정 메모:* `browser_gate2.mjs` 첫 실행에서 `runtime/ui.js`의 `#ns-apply`가 설정을 `localStorage`에 저장한 뒤 `location.reload()`를 호출하는 특성 때문에 Flow 2(`bank2`)가 reload 전에 `#verify`를 클릭하는 race가 발생했습니다. 탭별 고유 키(`sk-scripted-gate2-flow1`, `sk-scripted-gate2-flow2`)와 reload 완료 가드를 추가해 해결하고 전체 재실행 통과했습니다.

---

## 4. 누적 시간 vs 예산

- Gate 1: 약 1.5h
- Step 0 + Gate 2: 약 0.5h
- **누적: 약 2.0h / 13.0h (Gate 2 예산, 기한 2026-12-30)**

---

## 5. 다음 단계 (확인 후 시작)

**Step 2 — 심사위원 경험 (Gate 3, 누적 예산 18h, 기한 2027-01-02):**
- 첫 화면 카피 및 버튼 2개(`Try the 60-second demo` / `Use my own AI model`)
- 60초 동선(B2A 5초 오프닝 포함)
- 동의 카드(연결 대상 origin + 전달 정보 목록 명시), 읽기 전용 가족 의견 카드, 접을 수 있는 증거 패널(`Why was this blocked?`), 원래 거래/새 거래 나란히 영수증, 초기화 및 시나리오 재실행
- 수동 테스트 3개 메커니즘(수취인 변경 — bridge frame storage 분리 고려, 외부 조회 실패, 동일 청구서 재제출) 설계·구현 및 배포 확인

---

## 6. Blocker / 확인 사항

- **Gate 2 blocker:** 없음.
- **Gate 3 사전 확인 사항:** 현재 `scripts/deploy_cloudflare.mjs`는 따까리 VM의 `/opt/hatch/bin/cloudflare` 커넥터 CLI 기준입니다. Gate 3 배포 확인 시 따까리 VM을 통해 배포할지, 로컬 환경의 다른 배포 경로를 쓸지 Gate 3 시작 시 함께 결정해 주세요. (자격증명·토큰은 채팅에 넣지 마세요.)
