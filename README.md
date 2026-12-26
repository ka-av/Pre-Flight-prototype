# Razorpay Pre-Flight

A guardrail that scans Razorpay Checkout and Webhook code for payment bugs before go-live. When it cannot prove the code is safe, it stops and asks a developer instead of passing it.

Unofficial prototype for a product case study. Not affiliated with Razorpay.

## Where the AI is

The demo calls Google Gemini in two places, from the server (`api/`):

1. **Code review.** After the rules run, Gemini reviews the payment logic. It can add yellow warnings. It cannot remove a rule's finding, clear a red block or create one.
2. **Recovery messages.** Gemini writes a message for each affected sample order. The order ID and every amount are checked against the order before the message is shown.

The red blocks, the order checks and the totals use fixed rules and arithmetic, not AI. The rule explanations and the preset fixes were written in advance.

If Gemini is busy, over its free limit or not set up, the app uses the rules-only review and template messages instead. The label always says which one you are looking at, and **Turn AI off** switches it off.

**Do not paste private code or keys.** Scanned code goes to Gemini's free tier, and Google can use free-tier content to improve its products. The app removes Razorpay keys and obvious secrets first, but that is only a safety net.

## How it decides

| Layer | What it does | Result |
|---|---|---|
| **1. Deterministic gate** (`src/engine/deterministicRules.ts`) | Static checks with no AI: hardcoded keys, missing HMAC check, client-supplied amounts, parsed webhook bodies, `http://` callbacks | RED blocks the deploy and cannot be signed off |
| **2. Fail-closed reviewer** (`src/engine/semanticReview.ts`) | Payment logic: fulfilment on redirect, retries, secret mix-ups, unsafe comparison, missing context | YELLOW needs a fix or a sign-off with a reason |

GREEN needs both: no findings, and positive proof in the code for signatures, secrets, retries and fulfilment.

## Recovery step

Fixing the code does not undo orders that already went out. When a scan finds a bug that can cost money, the **Recovery** tab checks 10 made-up sample orders for ones that were underpaid or fulfilled twice, totals the money at risk and drafts a message for each (`src/recovery/`).

- The checks are plain arithmetic, with no AI. If the data cannot settle an order, it is marked "Needs a person" and left out of the total.
- Gemini writes the messages, with a template as the fallback. Nothing is sent.

Visitors need no key or login.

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

Click the button, sign in, and press **Deploy**. To turn the AI on, create a free key in [Google AI Studio](https://aistudio.google.com/apikey), add it to the Vercel project as the environment variable `GEMINI_API_KEY`, and redeploy. Never put the key in the code. Without it, the app runs on rules only and says so.

After it deploys, open the link in a private window to confirm that it loads without a login. If it asks for one, turn off Deployment Protection in the Vercel project settings.

The static build also works on Netlify (build command `npm run build`, publish directory `dist`), but the AI features need Vercel.


## AI setup

- `api/review.ts` and `api/message.ts` call `gemini-3.5-flash-lite`, and try once more if it is slow or busy.
- The key stays on the server. Reviewed code is not stored or logged by this app.
- Each visitor is limited to 8 AI calls a minute and 60 a day, counted per server instance.
- `npm run dev` does not serve `/api`, so it runs on rules only. Use `npx vercel dev` to test the AI locally.

## Evals

`src/engine/evalCases.ts` holds 15 labelled snippets: 8 bugs, 3 ambiguous and 4 clean, across Node.js and Python.

| Metric | Result | Target |
|---|---|---|
| Critical Bug Recall | 100% (8/8, 7 hard-blocked) | 100% |
| False Negative Count | 0 | 0 |
| Yellow Flag Rate on Ambiguous Snippets | 100% (3/3) | 100% |
| False Positive Rate on Clean Snippets | 0% (0/4) | 0% |

A bug counts as caught when the verdict is not GREEN and the expected rule fired. The snippets were written alongside the rules, so these numbers show the rules work as designed. They do not measure accuracy on real merchant code. See [LIMITATIONS.md](LIMITATIONS.md).
