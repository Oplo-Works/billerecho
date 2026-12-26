# BillerEcho — 113-Second Video Script & Shot List

> **Recording Rules:** Record directly against the live deployed HTTPS sites (`https://billerecho-demo-bank.pages.dev/` and `https://billerecho-demo-utility.pages.dev/`). Narrate in **Minkyu's own voice** with English subtitles (**no AI narration**). Spoken script is paced at ~2.2 words/sec (~250 words total) to fit 113 seconds cleanly.

## Pre-Recording Checklist

- Browser: Chrome incognito or cleared site data (`localStorage` / `sessionStorage` empty), viewport `1440×900` or `1920×1080`, zoom `100%` (or `110%` for readable text on 1080p capture).
- Tab 1: `https://billerecho-demo-bank.pages.dev/`
- Tab 2: `https://billerecho-demo-utility.pages.dev/`
- Tab 3 (optional for 105–113s): `https://github.com/Oplo-Works/billerecho/tree/master/schema`
- Optional for 16–27s live-agent beat: paste your BYOK key off-camera before recording (never show an API key on screen!), OR keep Zero-Key mode visible and state plainly that Zero-Key runs the same cross-origin call path with no model.
- Microphone check & turn off desktop notifications.

---

## Second-by-Second Shot List & Spoken English Script

| Time | Segment | On-Screen Action (Live Site) | Spoken English Script (Read Verbatim) |
|---|---|---|---|
| **0–7s** | Hook (`Real bill. Right amount. Wrong recipient.`) | Tab 1 top hero: hold on **`Real bill. Right amount. Wrong recipient.`** and B2A split card (`Human View` vs `Structured verify_bill View`). Cursor briefly traces `DU-10482`, `$486.20`, `…9174`. | "Real bill. Right amount. Wrong recipient. Merchants structure data so agents can sell. Billers must publish it so agents can verify trust." |
| **7–16s** | Ordinary bill & family review note | Scroll slightly down to `Payment request under review` and the yellow **READ-ONLY · NO OVERRIDE AUTHORITY** family review card. | "This electric bill looks completely genuine: Demo Utility Co., bill DU-10482, $486.20. Even the family note says it looks like their usual bill." |
| **16–27s** | Real agent interprets request | Click **`Verify with Demo Utility Co.`** (with BYOK active — or Zero-Key banner visible). Watch the assistant panel show `Demo Bank Assistant` invoking `website_get_payment_request` and preparing the handoff. | "Instead of trusting the text, Demo Bank's agent reads the structured payment request and prepares to verify the recipient directly with the biller's agent site." |
| **27–38s** | Cross-site consent & disclosure | Pause on the amber `.ns-consent` card showing `billerecho-demo-utility.pages.dev`, `syn_link_acct_parent_01`, `DU-10482`, `$486.20`, and the `sha256:` payee hash. | "Nothing leaves Demo Bank yet. The consent card names the pre-registered origin and shares only zero-PII fields: a synthetic link token, bill reference, amount, and payee hash." |
| **38–50s** | Biller response & payee mismatch | Click **`Allow`**. Wait for the turn to complete and show `Why was this blocked?` auto-opened with `requested_payee_suffix: …9174` vs `registered_payee_suffix: …4821` and `binding_check: FRESH MATCH`. | "Once allowed, Demo Utility Co. returns its official record inside private sly_data, never inside the model prompt. The full payee IDs do not match: 9174 versus 4821." |
| **50–60s** | Original payment blocked & policy basis | Point to the red `Model text is NOT a policy input` badge, disabled `#verify` button, and the red `Original transaction: req_demo_1` card (`PAYEE_MISMATCH_BLOCKED`). | "Even if the model or family says approve, deterministic code blocks the original transaction permanently. No button or chat message can reopen or pay it." |
| **60–73s** | Rebuild separate tx & compare both | Click **`Rebuild separate payment with registered payee`**. Scroll to show **both** cards side by side: red `req_demo_1` (terminal) and new `req_rebuilt_…` (`replaces req_demo_1`, `family_review: none`). | "To recover safely, the user explicitly rebuilds a separate transaction using the official recipient 4821. Notice the new ID inherits zero family notes and zero prior approvals." |
| **73–85s** | Reverify rebuilt tx & owner approval | Click **`Reverify rebuilt transaction with Demo Utility Co.`** → click **`Allow`** → wait for `OWNER_APPROVAL` → point to the amber `Owner approval required` panel and click **`Approve as account owner`**. | "The rebuilt transaction goes through a fresh cross-site verification with a new binding ID. Only after every field matches can the account owner grant fresh approval." |
| **85–96s** | Simulated payment complete & receipt | Click **`Execute simulated payment`**. Scroll to show the green `Receipt — Blocked Original vs Completed Rebuilt Payment` side-by-side card (`$0.00` blocked vs `$486.20` simulated, `PAID`). | "Simulated payment completes against the exact approved request. One receipt records both facts: the original attempt paid zero and stayed blocked; the rebuilt transaction paid 486.20." |
| **96–105s** | Duplicate resubmission blocked | Click **`Test 3: Resubmit same bill`** at top (or show `#duplicate-rejection-banner` with `Rejected duplicate submission req_resubmit_1: OBLIGATION_LOCKED`). | "If the same bill is resubmitted under a brand-new transaction ID, the bill-level obligation lock rejects it immediately. One bill, one payment." |
| **105–113s** | Open verification schema & two origins | Quick cut: Tab 2 (`billerecho-demo-utility.pages.dev/`) showing published synthetic records (masked suffixes) → Tab 3 (`schema/verify_bill.schema.json` on GitHub). End on tagline. | "BillerEcho runs live across two independent origins using an open verify_bill schema—for utilities, telecom, rent, and tuition. Check with the biller before you pay." |

---

## Ready-to-Use English Subtitles (SRT)

Save the block below as `billerecho-113s.srt` for direct import into your video editor:

```srt
1
00:00:00,000 --> 00:00:07,000
Real bill. Right amount. Wrong recipient.
Merchants structure data so agents can sell. Billers must publish it so agents can verify trust.

2
00:00:07,000 --> 00:00:16,000
This electric bill looks completely genuine: Demo Utility Co., bill DU-10482, $486.20.
Even the family note says it looks like their usual bill.

3
00:00:16,000 --> 00:00:27,000
Instead of trusting the text, Demo Bank's agent reads the structured payment request
and prepares to verify the recipient directly with the biller's agent site.

4
00:00:27,000 --> 00:00:38,000
Nothing leaves Demo Bank yet. The consent card names the pre-registered origin
and shares only zero-PII fields: a synthetic link token, bill reference, amount, and payee hash.

5
00:00:38,000 --> 00:00:50,000
Once allowed, Demo Utility Co. returns its official record inside private sly_data,
never inside the model prompt. The full payee IDs do not match: 9174 versus 4821.

6
00:00:50,000 --> 00:01:00,000
Even if the model or family says approve, deterministic code blocks the original transaction permanently.
No button or chat message can reopen or pay it.

7
00:01:00,000 --> 00:01:13,000
To recover safely, the user explicitly rebuilds a separate transaction using the official recipient 4821.
Notice the new ID inherits zero family notes and zero prior approvals.

8
00:01:13,000 --> 00:01:25,000
The rebuilt transaction goes through a fresh cross-site verification with a new binding ID.
Only after every field matches can the account owner grant fresh approval.

9
00:01:25,000 --> 00:01:36,000
Simulated payment completes against the exact approved request.
One receipt records both facts: the original attempt paid zero and stayed blocked; the rebuilt transaction paid 486.20.

10
00:01:36,000 --> 00:01:45,000
If the same bill is resubmitted under a brand-new transaction ID,
the bill-level obligation lock rejects it immediately. One bill, one payment.

11
00:01:45,000 --> 00:01:53,000
BillerEcho runs live across two independent origins using an open verify_bill schema—
for utilities, telecom, rent, and tuition. Check with the biller before you pay.
```
