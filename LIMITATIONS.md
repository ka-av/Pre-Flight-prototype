# Known limitations

## What the scores do and do not show

- The 15 eval snippets were written alongside the rules. 100% recall on them is a regression check, not a measure of accuracy on real merchant code.
- The evals run in simulated mode only. Live LLM mode has no benchmark yet.
- A successful live LLM review has not been tested end to end, because no key was used during the build. Error handling and reply parsing are tested.

## No LLM in the default demo

- **The default demo calls no LLM.** The scans and order checks run as fixed rules. The explanations, preset fixes and recovery messages are prewritten for this prototype.
- **Production would call one.** The plan is to use a real LLM for the Layer 2 review and the recovery messages. That has not been built for the messages or proven for the review.

## Blind spots in the static analysis

- **It is not a real parser.** The engine uses a small tokenizer, regular expressions and simple value tracing. It does not build a full syntax tree.
- **One snippet at a time.** Code in other files is unknown, which gives YELLOW.
- **Routes it recognises:** `app.post(...)` style Express routes, Flask decorators, and handlers with a `req` or `request` parameter. `router.route().post()`, Next.js App Router handlers and class-based controllers are not recognised and give YELLOW.
- **Fulfilment is found by name.** It looks for patterns such as `status = 'paid'` or `fulfillOrder()`. An unusual name can hide fulfilment, although the unknown call still gives YELLOW.
- **Database calls are trusted by method name.** `db.query()` and `Product.findById()` count as visible lookups. A misleading helper with one of those names would be believed.
- **Constraints are assumed.** `ON CONFLICT DO NOTHING` only works if the event ID column is unique. The tool cannot see the schema.
- **Environment variables are trusted by name.** If `RAZORPAY_WEBHOOK_SECRET` holds the wrong value, the tool cannot tell.
- **`http://` URLs** are flagged only when nearby text suggests a callback, webhook or payment.
- **Secrets are matched by name.** A literal secret stored under an unrelated name is caught only if it reaches the Razorpay client or an HMAC call.

These gaps mean "zero silent passes" holds only inside each rule's scope. A GREEN is not a security audit.

## Recovery step

- **The orders are made up.** They do not come from a Razorpay account, and the total does not estimate any real merchant's loss.
- **It is not linked to the scanned code.** The scan decides which checks run. The same sample orders are used every time.
- **Two problems only:** underpaid orders and orders fulfilled twice. Forged payments and paid orders that never shipped are not covered.
- **Messages are templates, also in live LLM mode.** They contain a placeholder instead of a payment link, and nothing is sent.

## Trade-offs

- **More warnings, fewer misses.** Safe code that relies on hidden middleware gets YELLOW. The Dev Override Rate is there to show when this becomes too much.
- **The wrong-secret bug is YELLOW, not RED.** It depends on what a variable name means, so it belongs to Layer 2.
- **Automatic fixes are limited.** Presets have complete patches. Custom code gets only small safe edits, and the rest is listed as guidance.
- **Sign-offs last for the session.** They are not saved, linked to a person or exported.
- **"~800ms" is a budget, not a measurement.** The panel shows the real time for each scan. A live LLM review will probably take several seconds.
- **The simulated reviewer is not AI.** It is a rule-based stand-in for the model, and the app labels it as simulated.
