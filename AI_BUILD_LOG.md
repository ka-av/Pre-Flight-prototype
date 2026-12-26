# AI Build Log

## AI tools and models used

- **Claude Opus 5.6** in a Claude Code project: spec review, research, code, tests and documentation.
- **Gemini 3.5 Flash-Lite**: the live AI inside the prototype.
- **Gemini Pro**: produced the key build prompt that Claude worked from.
- **Claude**, in separate threads of the same project: revised the one-pager, built the pitch deck and wrote the video script.

## Key prompts and workflow

1. Claude received a detailed build prompt from Gemini Pro (product concept, two-layer architecture, rules, presets, 15-case eval suite, visual design, delivery steps) and a one-pager.
2. The prompt required a written proposal before any code, and human approval before any change to the idea.
3. Claude compared the prompt with the one-pager, checked the rules against Razorpay's public docs and SDK source, and wrote a proposal. It listed seven unclear points and five optional suggestions.
4. The proposal was approved with all five suggestions before coding began.
5. Claude built the engine first, then the evals and unit tests, then the interface.
6. The revenue recovery step was added after human approval, to fit the "Recover & Grow with AI" track.
7. The live AI was then moved to Gemini, with a key held on the server, so visitors see real AI without a key of their own.

The design is inspired by Bloom filters, which allow false positives but never false negatives: flag anything unclear, never silently pass it. The prototype does not implement a Bloom filter, and it cannot guarantee zero false negatives on real code.

One Claude agent built the prototype. No sub-agents were used.

**AI inside the product.** The live demo calls Google Gemini to review payment logic and to write the recovery messages. Fixed rules make every red block, and Gemini can only add yellow warnings. If Gemini is unavailable, the app uses rules and templates and says so. The rule explanations and preset fixes were written in advance.

## What AI did

**Gemini Pro** turned my idea into the build prompt, which set out how to execute it: architecture, rules, presets, eval split and design direction.

**Claude**:

- Wrote the code, tests, presets, patches, README and LIMITATIONS.
- Proposed the reading of each unclear point, such as when a missing signature check is red and when it is yellow.
- Proposed the five additions: an order-status guard, a stored order ID check, a captured-payment check, the Patch-to-Pass metric and the "unofficial" notice.
- Proposed and built the recovery step: checks on made-up sample orders, a total at risk and drafted messages.

## What I decided or built myself

I proposed the overall idea without using AI, for the "Recover & Grow with AI" track. That includes using the Bloom filter concept as the inspiration for a payment integration check.

I then used Gemini Pro to turn the idea into a build prompt, and Claude to build it. I reviewed Claude's proposal and approved its five additions before any code was written.

## One AI output I rejected, corrected or improved, and why

I improved Claude's first version of the prototype by adding the recovery step.

That version only caught bugs before go-live. I questioned whether it really fitted the "Recover & Grow with AI" track. Claude agreed that it only partly did, because it prevented losses but recovered nothing, and suggested a recovery step as one option. I chose to add it. The app now also finds sample orders that were already underpaid or shipped twice, totals the money at risk and drafts a message to help get it back.

## Bugs the tests found in the AI's own code

Claude found and fixed these during the build. They are not human corrections.

- `data.get("amount")` on a Flask request body was treated as a database lookup, so a client-controlled amount passed. A unit test caught it.
- `http://localhost.evil.com` was treated as a local URL. A unit test caught it.
- Eval case C4, a clean Python webhook, was wrongly flagged YELLOW because of a database model constructor.
- After an edit, the old GREEN verdict stayed on screen. A browser check caught it, and the banner now says "SCAN OUT OF DATE".

## Verification steps

- 145 automated tests pass, including the 15 eval cases. Run `npm test` to repeat them.
- Preset files pass a syntax check in Node.js and Python. They were not run against a live Razorpay account.
- The full demo was clicked through in Chrome at 1280×720, and the layout was checked at 390px wide.
- Gemini was checked once with a real key, on 26 December 2026: 29 reviews (the presets, their fixes and the 15 eval snippets) and 4 recovery messages. All 29 final verdicts were as expected, and Gemini added no warning to the 12 safe or fixed snippets. It answered 26 of the 29; the other 3 were slow or busy and used the rules-only fallback. All 4 messages passed the order ID, amount and link check.
- After that check, the slow backup model (Gemini 3.6 Flash) was replaced with a quick second try.
- Razorpay behaviour was checked against its docs: [webhook validation](https://razorpay.com/docs/webhooks/validate-test), [webhook best practices](https://razorpay.com/docs/webhooks/best-practices) and [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps).
- The SDK timing note comes from reading npm `razorpay` 2.9.6, 2.9.8 and 2.9.9. The first two compare with `===`, and 2.9.9 uses `timingSafeEqual`.

## Known limitations and risks

See [LIMITATIONS.md](LIMITATIONS.md). The main ones:

- The eval snippets were written alongside the rules, so the scores do not measure real-world accuracy.
- The analysis uses pattern matching and simple tracing, not a full parser.
- Gemini can be wrong and its answers can vary, so it never clears a finding. The free tier has a shared limit.
- The recovery step uses made-up orders and template messages. It does not connect to Razorpay or send anything.
