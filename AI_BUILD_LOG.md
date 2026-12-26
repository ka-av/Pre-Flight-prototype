# AI Build Log

> Sections marked **[KAAVYA TO FILL IN]** are blank on purpose. Everything else describes what happened during the build.

## AI tools and models used

- **Claude Opus 5.6** in a Claude Code project: spec review, research, code, tests and documentation.
- **[KAAVYA TO FILL IN]** Any other AI tools, for example for the original prompt, one-pager, deck or video.

## Key prompts and workflow

1. Claude received a detailed build prompt (product concept, two-layer architecture, rules, presets, 15-case eval suite, visual design, delivery steps) and a one-pager.
2. The prompt required a written proposal before any code, and human approval before any change to the idea.
3. Claude compared the prompt with the one-pager, checked the rules against Razorpay's public docs and SDK source, and wrote a proposal. It listed seven unclear points and five optional suggestions.
4. The proposal was approved with all five suggestions before coding began.
5. Claude built the engine first, then the evals and unit tests, then the interface.

One agent did the work in one session. No sub-agents were used.

## What AI did

- Wrote the code, tests, presets, patches, README and LIMITATIONS.
- Proposed the reading of each unclear point, such as when a missing signature check is red and when it is yellow.
- Proposed the five additions: an order-status guard, a stored order ID check, a captured-payment check, the Patch-to-Pass metric and the "unofficial" notice.

## What I decided or built myself

The product concept, architecture, rules, presets, eval split and design direction came from the original prompt, not from Claude.

**[KAAVYA TO FILL IN]** What you decided or built yourself, and why. Credit anyone else who contributed.

## One AI output I rejected, corrected or improved, and why

**[KAAVYA TO FILL IN]**

## Bugs the tests found in the AI's own code

Claude found and fixed these during the build. They are not human corrections.

- `data.get("amount")` on a Flask request body was treated as a database lookup, so a client-controlled amount passed. A unit test caught it.
- `http://localhost.evil.com` was treated as a local URL. A unit test caught it.
- Eval case C4, a clean Python webhook, was wrongly flagged YELLOW because of a database model constructor.
- After an edit, the old GREEN verdict stayed on screen. A browser check caught it, and the banner now says "SCAN OUT OF DATE".

## Verification steps

- 113 automated tests pass, including the 15 eval cases. Run `npm test` to repeat them.
- Preset files pass a syntax check in Node.js and Python. They were not run against a live Razorpay account.
- The full demo was clicked through in Chrome at 1280×720, and the layout was checked at 390px wide.
- `/api/review` was called with a missing key, a rejected key, an invalid body and oversized code. A successful review with a real key was not tested.
- Razorpay behaviour was checked against its docs: [webhook validation](https://razorpay.com/docs/webhooks/validate-test), [webhook best practices](https://razorpay.com/docs/webhooks/best-practices) and [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps).
- The SDK timing note comes from reading npm `razorpay` 2.9.6, 2.9.8 and 2.9.9. The first two compare with `===`, and 2.9.9 uses `timingSafeEqual`.

## Known limitations and risks

See [LIMITATIONS.md](LIMITATIONS.md). The main ones:

- The eval snippets were written alongside the rules, so the scores do not measure real-world accuracy.
- The analysis uses pattern matching and simple tracing, not a full parser.
- The public demo uses a rule-based simulated reviewer, not a live LLM.
