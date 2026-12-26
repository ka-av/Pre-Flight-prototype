# Razorpay Pre-Flight

A guardrail that scans Razorpay Checkout and Webhook code for payment bugs before go-live. When it cannot prove the code is safe, it stops and asks a developer instead of passing it.

Unofficial prototype for a product case study. Not affiliated with Razorpay.

## How it decides

| Layer | What it does | Result |
|---|---|---|
| **1. Deterministic gate** (`src/engine/deterministicRules.ts`) | Static checks with no AI: hardcoded keys, missing HMAC check, client-supplied amounts, parsed webhook bodies, `http://` callbacks | RED blocks the deploy and cannot be signed off |
| **2. Fail-closed reviewer** (`src/engine/semanticReview.ts`) | Payment logic: fulfilment on redirect, retries, secret mix-ups, unsafe comparison, missing context | YELLOW needs a fix or a sign-off with a reason |

GREEN needs both: no findings, and positive proof in the code for signatures, secrets, retries and fulfilment.

Everything runs in the browser by default. No key or login is needed.

## Run locally

Needs Node.js 22 or later.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests and the 15-case eval suite
npm run eval     # eval suite only, with the summary table
npm run build
```

## Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fka-av%2FPre-Flight-prototype)

Click the button, sign in, and press **Deploy**. There are no environment variables to set. After it deploys, open the link in a private window to confirm that it loads without a login. If it asks for one, turn off Deployment Protection in the Vercel project settings.

The static build also works on Netlify (build command `npm run build`, publish directory `dist`), but live LLM mode needs Vercel.

## Demo Walkthrough (90s)

Record at 1280×720. Press **Reset Demo** between takes.

| Time | Click | What to show |
|---|---|---|
| 0:00–0:10 | Nothing yet | Preset 1 is loaded. The code looks clean and uses the Razorpay SDK. |
| 0:10–0:30 | **Run Pre-Flight Scan** | **RED**. Line 42 trusts `req.body.amount`, so an attacker can pay ₹1 for a ₹4,999 item. Layer 2 also finds the redirect and retry bugs. |
| 0:30–0:40 | **Diff** | The patch adds a server-side price and a deduplicated webhook. |
| 0:40–0:50 | **Apply Fix & Re-Scan** | The verdict flips to **GREEN**, with the proof listed under Layer 2. |
| 0:50–1:10 | **Ambiguous / Partial Snippet** | **YELLOW**. `processOrder()` is not shown, so the tool refuses to guess. |
| 1:10–1:18 | **Sign off**, type a reason, **Confirm** | The banner stays yellow and the override rate moves. |
| 1:18–1:30 | **View Eval Results** | The 15 labelled snippets run live in the browser. |

## Live LLM mode (optional)

Click **Simulated AI Mode** in the Layer 2 header to switch, then paste your own Anthropic API key. The key stays in memory for that tab, goes to `/api/review` with each scan, and is not stored or logged by this app.

- The model (`claude-opus-5-6`) can add warnings but cannot remove local ones or clear a RED.
- An error, a timeout or an unreadable reply becomes YELLOW.
- `npm run dev` does not serve `/api`. Use `npx vercel dev`.
- Your code is sent to Anthropic in this mode. This model needs 30-day data retention.

## Evals

`src/engine/evalCases.ts` holds 15 labelled snippets: 8 bugs, 3 ambiguous and 4 clean, across Node.js and Python.

| Metric | Result | Target |
|---|---|---|
| Critical Bug Recall | 100% (8/8, 7 hard-blocked) | 100% |
| False Negative Count | 0 | 0 |
| Yellow Flag Rate on Ambiguous Snippets | 100% (3/3) | 100% |
| False Positive Rate on Clean Snippets | 0% (0/4) | 0% |

A bug counts as caught when the verdict is not GREEN and the expected rule fired. The snippets were written alongside the rules, so these numbers show the rules work as designed. They do not measure accuracy on real merchant code. See [LIMITATIONS.md](LIMITATIONS.md).
