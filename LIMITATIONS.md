# Known limitations

## What the scores do and do not show

- The 15 eval snippets were written alongside the rules. 100% recall on them is a regression check, not a measure of accuracy on real merchant code.
- The 15-case eval suite in the app runs on rules only. It does not measure Gemini.
- Gemini was checked once with a real key on our own presets and eval snippets: all 29 final verdicts were as expected, 3 of them from the fallback because Gemini was slow or busy. The rules alone give the same verdicts, so this shows that Gemini added no false alarms there. It does not show how many extra bugs it finds.

## Limits of the live AI

- **It can be wrong.** Gemini may miss a bug or warn about safe code. That is why it can only add warnings and never decides a red block or a green pass alone.
- **Answers can vary.** The same code can get different warnings on different runs. A repeat scan in the same tab reuses the first answer.
- **When Gemini is unavailable, the rules decide alone.** The label says so, but a green then has no AI review behind it.
- **The free tier has limits.** All visitors share one quota. When it runs out, the app uses rules and templates until it resets.
- **The visitor limit is basic.** It is kept in memory per server instance, so a determined visitor could get around it.
- **Free-tier content can be used by Google** to improve its products. Production would need a paid tier or another agreement, and the merchant's consent.
- **Secret removal is best effort.** It catches Razorpay keys and values stored under names such as `secret` or `token`.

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
- **The message check covers facts, not tone.** It checks the order ID, the amounts and the links. A person still needs to read each message.
- **Nothing is sent,** and messages contain a placeholder instead of a payment link.

## Trade-offs

- **More warnings, fewer misses.** Safe code that relies on hidden middleware gets YELLOW. The Dev Override Rate is there to show when this becomes too much.
- **The wrong-secret bug is YELLOW, not RED.** It depends on what a variable name means, so it belongs to Layer 2.
- **Automatic fixes are limited.** Presets have complete patches. Custom code gets only small safe edits, and the rest is listed as guidance.
- **Sign-offs last for the session.** They are not saved, linked to a person or exported.
- **"~800ms" is a budget, not a measurement.** The panel shows the real time for each scan. A Gemini review takes longer.
- **The simulated reviewer is not AI.** It is a set of rules that runs with or without Gemini, and the app labels it as rules only.
