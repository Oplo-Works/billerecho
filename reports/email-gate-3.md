- **수신 (To):** mkp@muse.ai
- **제목 (Subject):** [BillerEcho] Gate 3 통과

---

## 요약

Step 2 (Gate 3 심사위원 경험) 구현과 로컬 두 origin 대상 전체 테스트(`npm test`, Gate 1/2/3 브라우저, 로컬 `check_partner.mjs`, 로컬 `check_site.mjs --local-site`, 프로덕션 빌드 dry-run)를 모두 통과했습니다.

배포 및 배포 상태 검증은 Minkyu 지시에 따라 **따까리 VM**에서 진행합니다. 로컬 배포 경로는 만들지 않았으며, `work/`, `dist*`, `node_modules/`, `*.zip`을 제외한 POSIX 호환 전달용 압축 파일(`billerecho-gate3-handoff.zip`)을 워크스페이스 루트에 생성했습니다.

> **이메일 발송 안내:** 현재 환경에서는 이메일을 직접 보낼 수 없어, 보고 전문을 `reports/email-gate-3.md`에 저장했습니다.

---

## 1. 구현 요약

- **첫 화면 및 60초 동선 (`sites/bank/index.html`, `sites/bank/site.js`):**
  - 지정 문구 그대로 배치: *Real bill. Right amount. Wrong recipient.* / *Your utility bill is genuine. But where is your $486.20 going?* / *BillerEcho checks directly with the utility company before you approve the payment.*
  - 버튼 2개: `Try the 60-second demo`, `Use my own AI model` (런타임 `details.ns-settings` 열기 및 `#ns-key` 포커스)
  - 하단 문구: `Fictional institutions. Synthetic records. Simulated payments. Live cross-site verification.`
  - 차별화 문장 1줄(발신자 진위·단순 보류 대비 청구기관 직접 수취인 대조 + 우회 불가 코드 차단 + 별도 거래 재구성).
  - B2A 오프닝(0~5초): *"To human eyes, the bill was genuine. To the agent, the recipient did not match."* 좌(사람 눈의 납부 요청) / 우(청구기관 에이전트 사이트 구조화 기록) 비교 카드.
  - 6단계 진행 레일(`#step-rail`) + `Reset demo` (`#reset-demo`: 원장·의무·binding·`engine.resetHistory()`·`engine.consent.clear()` 초기화).
- **강화된 동의 카드 (단일 카드 유지):**
  - 공식 런타임의 `.ns-consent` 안에 `.consent-disclosure`를 주입(중복 다이얼로그 미생성, 기존 버튼 보존).
  - 사전 등록된 대상 origin + 0-PII 전달 항목 4개 명시: 합성 연결 토큰(`syn_link_acct_parent_01`), 청구 번호(`DU-10482` 등), 금액, 요청 수취인 SHA-256 해시(`sha256:<16 hex>`).
  - 동의 전 및 거부 후 partner 접촉 0건.
- **읽기 전용 가족 검토 의견 카드:** `READ-ONLY · NO OVERRIDE AUTHORITY` 명시, persona switch 및 원본 거래 실행 버튼 없음.
- **접을 수 있는 증거 패널 (`#evidence-panel`, `Why was this blocked?`):** 두 수취인 끝자리 비교, 출처(`Demo Utility Co.` 공식 기록, private `sly_data.bill_evidence`), `request_id`/`verification_id` binding 검증 결과, 정책 판정 근거, **`Model text is NOT a policy input`** 명시. 보류 상태(`UNVERIFIED_HELD`)에는 막다른 화면 대신 재시도 버튼(`#retry-normal-verify`) 제공.
- **나란히 비교 영수증 (`#receipt-panel`):** 원래 거래(`PAYEE_MISMATCH_BLOCKED`, `$0.00`, 종결)와 새 재구성 거래(`SIMULATED_PAYMENT_COMPLETE`, `replaces_blocked_tx_id`, 검증 수취인 `…4821`, `PAID`)를 한 장에 나란히 표시. 정상 직접 승인(`DU-10483`) 시 단일 완료 영수증 표시.
- **Zero-Key Deterministic Mode:** API 키 없이도 실제 cross-origin `verify_bill` 호출·동의 카드·`sly_data` 전송·결정론적 정책 판정을 실행하며, 배너로 모델 미사용 상태를 명시. BYOK/conformance stand-in 키가 있으면 `LlmClient.prototype.chat` 원본이 그대로 실행됨.
- **마스킹:** Bank와 Utility 양쪽 DOM에 전체 합성 ID(`payee_demo_full_*`) 미노출, 끝자리(`…9174`, `…4821`)만 표시.

---

## 2. 수동 테스트 1·2·3 메커니즘 및 설계 근거

- **수동 테스트 1 (수취인 변경) — 단일 청구기관 합성 레코드 테이블 방식:**
  - *이유:* Gate 1에서 확인됐듯 브라우저 third-party storage 격리로 인해 `Demo Utility Co.` 페이지의 `localStorage` 토글이 `Demo Bank` 안의 숨겨진 `bridge/action-bridge.html` iframe에 전달되지 않음.
  - *선택:* 두 번째 청구기관을 만들지 않고, 단일 `demo_utility_co` 사이트(`sites/utility/data.js`)에 소규모 합성 청구 기록을 발행(`DU-10482` 기본 `…4821` 불일치, `DU-10483` `…9174` 일치, `DU-10484` 금액 불일치, `DU-10485` 고객 불일치, `DU-10486` 기납부 `PAID`).
  - 심사위원이 Bank에서 `Test 1: Official payee change (DU-10483)`를 누르고 검증하면 **재배포 없이 실제 cross-origin `verify_bill` 호출**로 판정이 `MATCH_OWNER_APPROVAL`로 뒤집힘.
- **수동 테스트 2 (외부 조회 실패):**
  - private `verification_binding` `sly_data`에 `simulate_outage: true`를 담아 전달하고, 이전 런타임 `sly_data`를 의도적으로 유지한 상태에서 조회 실패를 발생시킴. 이전 `MATCH` 증거가 binding 검사로 거부되어 `UNVERIFIED_HELD`로 보류됨을 직접 확인하고, `#retry-normal-verify`로 정상 복구 가능.
- **수동 테스트 3 (동일 청구서 재제출):**
  - 이미 지급/진행 중인 상태에서 누르면 새 `tx_id`(`req_resubmit_*`) 생성을 시도해 `OBLIGATION_LOCKED` 거부 배너 표시. 아직 `OUTSTANDING`일 때는 기납부 청구서 `DU-10486`(`PAID`) 시나리오로 전환해 cross-origin `ALREADY_PAID_BLOCKED_NO_RECOVERY`를 재현.

---

## 3. 수락 기준 1~6별 검증 결과 (로컬 빌드·로컬 두 origin 기준)

*(배포된 Cloudflare Pages URL에는 아직 Gate 3 코드가 반영되지 않았으며, 따까리 VM 배포 후 live 검증 예정.)*

| # | 수락 기준 | 검증 결과 |
|---|---|---|
| 1 | 설명 없이 60초 동선 완주 (차단→재구성→승인→영수증) | **PASS** (`browser_gate3.mjs`: Zero-Key 실제 cross-origin 완주) |
| 2 | 동의 카드에 origin·전달 정보 표시, 거부 시 partner 접촉 0건 | **PASS** (`hitsBeforeAnswer=0`, 거부 후 `utility hits=0`, origin + `syn_link_acct_parent_01` + `DU-10482` + `$486.20` + `sha256:` 확인) |
| 3 | 가족 의견 카드가 있어도 원래 거래 실행 버튼/경로 없음 | **PASS** (읽기 전용 카드, `#verify` 비활성, 승인 패널 숨김) |
| 4 | 수동 테스트 3개 동작 | **로컬 PASS / 배포 확인 대기** (`browser_gate3.mjs`에서 Test 1/2/3 + retry 복구 통과; 배포 상태 검증은 따까리 VM에서 실행 예정) |
| 5 | 초기화 후 재실행 시 동일 결과 | **PASS** (`#reset-demo` 후 `OUTSTANDING`, 거래 1건, 영수증 숨김, 재실행 시 동일 차단 재현) |
| 6 | Gate 1·2 테스트 전부 통과 | **PASS** (`npm test` 15/15, `browser_gate1.mjs` 12/12, `browser_gate2.mjs` 10/10) |

### 실행한 전체 검사 출력 요약
- `npm test`: **15/15 PASS** (Gate 1 단위 6/6 + Gate 2 단위 9/9)
- `tests/browser_gate1.mjs`: **12/12 PASS**
- `tests/browser_gate2.mjs`: **10/10 PASS**
- `tests/browser_gate3.mjs`: **13/13 PASS** (API 키 없음, 실제 로컬 두 origin)
- `check_partner.mjs` (로컬): **OK**
- `check_site.mjs http://127.0.0.1:4173/ --local-site`: **PASS** (25 PASS, `S2` local HTTP WARN 1건, 2 INFO — `CONFORMANCE_OTARI_API_KEY` 미설정으로 `P2 page.model` skip)
- `check_site.mjs http://localhost:4174/ --local-site`: **PASS** (25 PASS, `S2` local HTTP WARN 1건, 2 INFO — `CONFORMANCE_OTARI_API_KEY` 미설정으로 `P2 page.model` skip)
- 프로덕션 빌드 dry-run (`--bank-origin https://billerecho-demo-bank.pages.dev --utility-origin https://billerecho-demo-utility.pages.dev`): 성공 (이후 기본 로컬 `dist/` 복원)

*참고 수정:*
1. `sites/utility/data.js` 상단 주석에 `build_sites.mjs` 치환 대상 리터럴을 그대로 적었던 부분을 제거(`replace`가 코드 대신 주석을 치환해 `browser_gate1` outage 체크 1건이 실패했던 것을 수정).
2. `tests/browser_gate3.mjs`에서 Utility 페이지를 Bank보다 먼저 열어 `utilityHits()`가 42가 됐던 순서를 Bank 우선으로 조정.

---

## 4. 누적 시간 vs 예산

- Gate 1: 약 1.5h
- Step 0 + Gate 2: 약 0.5h
- Step 2 (Gate 3 로컬 구현·검증): 약 0.5h
- **누적: 약 2.5h / 18.0h (Gate 3 예산, 기한 2027-01-02)**

---

## 5. 따까리 VM 배포 및 검증 명령

`billerecho-gate3-handoff.zip` 압축 해제 후:

```bash
node scripts/build_sites.mjs \
  --bank-origin https://billerecho-demo-bank.pages.dev \
  --utility-origin https://billerecho-demo-utility.pages.dev
node scripts/deploy_cloudflare.mjs --dir dist/utility --project billerecho-demo-utility --network demo_utility
node scripts/deploy_cloudflare.mjs --dir dist/bank    --project billerecho-demo-bank    --network billerecho
node work/official/skills/agentify-website/scripts/check_partner.mjs \
  https://billerecho-demo-utility.pages.dev/demo_utility --origin https://billerecho-demo-bank.pages.dev
cd work/official && node conformance/check_site.mjs https://billerecho-demo-bank.pages.dev/
cd work/official && node conformance/check_site.mjs https://billerecho-demo-utility.pages.dev/
PHASE=base node tests/browser_gate1_deployed.mjs
```

---

## 6. Blocker 및 다음 단계

- **Blocker:** 없음.
- **다음 단계 (따까리 배포 검증 및 Minkyu 확인 후):** **Step 3 — Zero-Key / BYOK / 실제 모델 (Gate 4, 누적 예산 23h, 기한 2027-01-05, 기능 동결)** 및 Step 4 conformance·전체 테스트 표 재검증.
