# Sweet Fork v2 Decision Log

Record durable repo, product, architecture, tooling, branch, validation, security, and launch-readiness decisions here. Do not rely on chat history as the only source of truth.

## 2026-12-19 - "Describe Your Order": Durable Limits and Intake Tracking (Production Blockers)

### Status

Accepted. Melissa approved the deploy-preview version at commit `783a096`; its wording, layout and behavior are unchanged. Production stays off; the PR stays a draft and unmerged.

### Context

The daily read limit (60) and the monthly token cap (2,000,000) lived in function memory, so a cold start reset them. Inquiries did not record whether "Describe your order" filled them, or how long they took to send. Deploy previews share the production database.

### Options Considered

- A new table or a Postgres function for atomic increments: needs a migration applied to the shared production database.
- One `site_settings` row changed with a compare-and-swap on `updated_at` from app code: no migration, atomic enough, retries when two reads race.
- Moving the per-IP limit too: would store IP addresses in the database. Not asked for.

### Decision

- One `site_settings` row, `inquiry.describe_usage` (`is_public: false`, read and written with the service-role client): `{ day, reads, month, tokens }` in business time (Mountain). Reads reset each day, tokens each month. The row is created by the first read; no migration and no seed row. Logic lives in `src/lib/inquiries/describe-usage.ts`.
- Each read reserves a count first and refuses at 60 reads today or 2,000,000 tokens this month. Tokens are added after the call, including failed calls. If the counter cannot be read or written, there is no read and the customer goes back to the form with their note. The page also hides the option when the limits are spent or the counter cannot be read (`describe-flag.ts`).
- The per-IP limit (6 per hour) stays in memory. It is a burst guard; the durable daily and monthly limits bound the cost.
- `inquiries.metadata` gains `intakeMode` (`"describe"` when a read filled the form, otherwise `"form"`) and `secondsToSend` (server-computed from the form's start time; capped at 7 days). Keys follow the existing camelCase metadata keys. No new column and no migration.

### Consequences

- Preview and production share the counter, so preview reads count toward the live limits.
- If adding a read's tokens fails after the read, that read's tokens go uncounted (logged).
- `intakeMode` is lost if the customer reloads after a read (the draft does not store it), and a read that failed and fell back to the form counts as `"form"`.
- `secondsToSend` counts from when the page opened, so a restored draft counts from the reload.
- To turn the option on for the live site: set `NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED=true` for Production builds in Netlify, set `GEMINI_INQUIRY_API_KEY` for Production functions, redeploy production, and keep the Admin toggle on. The Admin toggle is already on in the shared row, so the build flag alone turns it on once the key is there.

## 2026-12-19 - "In My Own Words" Phase 0b: Deploy-Preview Only, Model and Caps Locked

- **Status**: Built on `claude/ai-inquiry-phase-0a` (draft PR to `main`). On for deploy previews only; production unchanged.
- **Context**: The Phase 0a benchmark (40 synthetic notes x 2) met the bar with `gemini-helium` at MINIMAL thinking: median 1.3 s, p95 3.1 s, explicit and relative dates 100%, 0 invented values, 0 injection leaks, about $0.0045 per read. The owners approved it and asked for a preview to test on real phones with Melissa.
- **Options considered**: Helium default thinking (7/80 failed, p95 8.7 s); lite models (fast but 82 to 87% on explicit dates and one invented count); a single thinking level for the chain (Hydrogen rejects MINIMAL).
- **Decision**:
  - Models: `gemini-helium` with MINIMAL thinking, `gemini-4-hydrogen` with LOW as fallback, via a new per-model `gemini.thinkingByModel` option. Both share one 8 s deadline.
  - Monthly token cap raised from 500,000 to 2,000,000 tokens (about 850 reads, about $4 a month at most).
  - Two gates, both required: `NEXT_PUBLIC_INQUIRY_DESCRIBE_ENABLED=true` (set only in netlify.toml's deploy-preview context; `NEXT_PUBLIC_` so it is baked in at build, because netlify.toml variables do not reach functions at run time) and Admin → Settings → Inquiry feature flags → "Let customers describe their order in their own words" (`describeEnabled`). The page and `POST /api/inquiries/describe` read the flag row with the service-role client; a missing key, missing row or read error means off (default off).
  - A separate key, `GEMINI_INQUIRY_API_KEY`. If it is blank the route answers "unavailable" and the customer gets the form with their note kept; it never falls back to the shared key or Claude.
  - Route checks: allowed origin, 4 KB body, the 20 to 1,200 character note schema, 6 reads per IP per hour and 60 per day. Logs hold counts and drop reasons only, never the note.
  - The UI on step 1 has two choices, "Step by step" (preselected) and "In my own words". Below the note box: a keyboard-mic tip and a small note linking to `/privacy#describe-note`. The quick check shows what was caught, the full date with its weekday, and at most 3 pre-written questions chosen by code (desserts, date, pickup or delivery, occasion, then flavors and time of day). The kitchen allergen disclosure shows when the helper filled allergy notes or the note contains an allergy word. "Looks right" fills the form, then runs the form's own checks: it lands on Review, or on the first step that still needs something. Every failure returns to the form with a calm message, and the note is kept as "In their words". 3 reads per page visit. Copy pass after owner feedback ("wordy", label unclear), same day: the choices are now "Fill out the form" (preselected) and "Describe your order" with a small sparkle icon (the owner asked for a "smart" cue; still no "AI" word on the order screen). On the describe screen the step tracker, the 20% bar and the required-fields line are hidden, because it is one box and not step 1 of 5. One sentence labels the box, the button reads "Fill in my form", and the top choice is the only way back (the second "step by step" link was removed; the typed note survives switching). The quick check is headed "Did I get this right?" with "Looks right" and "Edit my note". Second round, same day (owner: "less daunting, less scrolling"): one line under the choices, shown with the form only, says how they differ ("Go step by step, or describe your order and I'll fill in the form for you."); both labels stay on one line down to 320px; the example in the note box now covers two desserts with counts, the occasion, the date and pickup. **These classic-form trims are not behind the describe flag, so they reach the live form when this PR merges**: the "About 3 minutes…" line shows on step 1 only; the "Fields marked * are required" line is gone (each required field keeps its asterisk and the bottom bar lists what is still needed); the Review card no longer repeats contact details or the note (showing rows as they are filled would shift the fields while the customer types, so the block was removed); character counters show from 80% of the limit; step 2 time chips read "Morning / Midday / Afternoon / Evening" (the stored value and the label Melissa sees keep the hours); shorter pickup and colors helpers; email helper says "quote" instead of "receipt"; shorter confirmation opening and "Pickup or delivery" instead of "Fulfillment". Held for Melissa: removing "Budget flexibility" (changes what she collects) and renaming step titles (sent to analytics). Required fields, validation and submission are unchanged.
  - The privacy section is rendered only when the build flag is on, so the live privacy page does not change.
  - The Board's allergy word check now matches "allerg" (allergy, allergic, allergies).
  - GA4: the `inquiry_assist` event, with `assist_action` (opened, read_ok, read_failed, applied, switched_to_form) and `fields_filled`. Never any text.
- **Consequences**: The in-memory caps reset on a cold start (marked `shortcut:` in the route). **Before production is turned on**, the daily and 2,000,000-token monthly caps must move to one `site_settings` counter row, and `intake_mode` plus seconds-to-send must be stored in `inquiries.metadata` (Phase 1). Polish (same day): in describe mode the step title reads "Tell me about your order" ("Select Desserts" stays for Step by step). The privacy wording was checked against Google's Gemini API terms for paid services (effective March 23, 2026): no product improvement; kept for a limited time to catch misuse or meet legal requirements; may be processed in any country where Google has facilities.

## 2026-12-19 - "In My Own Words" Inquiry Path: Design Locked, Phase 0a Only

- **Status**: Accepted by the owners (Brandon, with Melissa's copy direction). Phase 0a built on `claude/ai-inquiry-phase-0a` (uncommitted); nothing customer-facing. Design: `docs/ai-inquiry-exploration.md`.
- **Context**: New customers should be able to describe their event in their own words instead of only the five-step form, without making the request longer or riskier, and while Melissa still gets the details she needs to quote. Inquiry ≠ quote ≠ booked ≠ paid ≠ fulfilled.
- **Options considered**: a fork screen before the wizard; a second door on the first wizard screen; a "fill this for me" helper inside each step; a chat assistant; a single note with AI sorting afterward (all compared in section 1 of the design doc).
- **Decision**:
  - Layout B: a second door ("In my own words" / "Step by step") on the first wizard screen, form preselected and unchanged. Describe → one AI read → quick check with at most 3 pre-written tap questions → the existing Review and send step. Any failure falls back to the form with the note kept.
  - The AI only suggests values: list picks, strictly formatted numbers/dates/ZIPs, or the customer's own words. It writes no customer-facing text and never touches prices, availability, the calendar or the database. `/api/inquiries` and its validators stay the only write path.
  - Gemini on the paid tier (billing reported enabled; re-check in AI Studio before Phase 0b). A separate Gemini key with a billing alert for the public route. Model chosen by the Phase 0a benchmark.
  - Caps: 3 reads per visit, 6 per IP per hour, 60 per day, 500,000 tokens per month for the public route, counted in one `site_settings` row (no migration). Server env flag per deploy context plus an Admin toggle under "Inquiry feature flags".
  - Voice: keyboard-microphone tip only in v1. No custom "Tap to talk" button and no `Permissions-Policy` change, so it works everywhere (including Instagram's in-app browser) with no permission prompts.
  - Copy: warm, in Melissa's voice, no "AI" label on the order screen; a short Google/Gemini disclosure on the privacy page, linked from the small note under the box. Exact wording finalized with Melissa after the preview demo.
  - Follow-ups: flavors then time of day as the optional questions; budget never asked; allergies never asked (captured if mentioned); no extra short-notice message on the quick check; Board view unchanged ("In their words" plus the existing checklist).
  - Tracking: `intake_mode` and `inquiry_assist` in GA4 (lists and counts only); mode and seconds-to-send in `inquiries.metadata` in Phase 1. Rollout: everyone sees the second door with the form preselected; review at 6 weeks or 30 describe submissions.
  - Phase 0a scope: `src/lib/inquiries/describe-intake.ts` (schema, prompt with a 35-day calendar, server checks), 40 synthetic test notes, `scripts/ai/describe-intake-eval.mjs`, and additive per-call options on the shared AI helper (`timeoutMs`, `maxOutputTokens`, `gemini.{apiKey,models,thinking}`, plus `buildGeminiGenerateParams` so the benchmark sends the exact production request). Defaults unchanged for the admin helpers.
  - Date rule: "Saturday", "this Saturday" and "next Saturday" mean the first Saturday after today (the quick check always confirms the full date); a day or month-day with no year means its next occurrence; past, vague, conflicting or two-date notes leave the date empty.
  - Allergies (accepted 2026-12-19, built in Phase 0b): the quick check shows the existing kitchen allergen disclosure line when the helper filled allergy notes or the note contains an allergy word; the Board's live allergy word check is widened to catch "allergic", "allergies" and similar forms.
  - Phase 0b must read the on/off flag on the server with the service-role client and fail closed: `/start-order` reads `inquiry.flags` with the public client, and that row is not public, so the read silently returns defaults (this also means today's "Allow inspiration links" toggle never reaches the live form). A blank pinned Gemini key returns "not configured" instead of falling back to the shared key.
- **Consequences**: No Phase 0b UI until the benchmark numbers are reviewed (bar: typical read about 3 to 4 s, p95 under 8 s, explicit dates 100%, zero invented values and zero injection leaks). The benchmark needs a real `GEMINI_API_KEY`; none is available locally. The parser drops anything that is not a list value, a valid date/ZIP/number, or text found in the note, so a manipulated model can only leave fields empty.

## 2026-12-19 - Public Reviews Are Static, And Photos Carry No Overlay Text

- **Status**: Implemented on `claude/marketing-lead-polish`; PR opened to `main`.
- **Context**: A UI/UX review found reviews hidden in an autoplay carousel (and absent on phones in the hero), marketing text printed over product photos, and a repeated card-per-sentence layout that read as templated.
- **Options considered**: keep the carousel and add pause controls; show all reviews at once; show three static reviews with the rest behind a native `<details>`.
- **Decision**: three static reviews plus `<details>` (no client JavaScript, no autoplay); one review on every product page; hero and product photos show the dessert with no gradient or text overlay; phone layout order is headline, buttons, photo, then supporting notes. The Google star rating, review count and profile link live in a new public site setting, `social.google` (owner-verified fallback: 4.9 stars, 25 reviews; the link is a Google Search reviews URL because `google.com/maps` links open the Maps app on iPhone and drop a directions pin on the home address), edited in Admin → Settings rather than synced; no review structured data is emitted for it. The existing GBP `reviewRequestUrl` was not reused because it is a write-a-review link, not the profile. The homepage gallery preview is a static grid, not an autoplay carousel.
- **Consequences**: `testimonial-carousel.tsx` is deleted. `heroEyebrow`, `heroCardEyebrow` and `heroCardHeading` content fields remain stored but unused. Copy changed only in code fallbacks; database-managed sections still need owner edits in Website Content.

## 2026-12-19 - Admin Photo Uploads Become Resized WebP With Descriptive Filenames

- **Status**: Accepted (`claude/admin-adhd-bugs-foundations`, PR #32 follow-up).
- **Context**: Phone photos uploaded from "Change my site" and Website Studio were stored as full-size originals with GPS/EXIF data and filenames like `<uuid>-assistant.jpg` or `IMG_1234.jpg`, which is slow to load and poor for image search.
- **Options considered**: client-side canvas WebP vs server-side `sharp`; keeping original filenames vs slugs from alt text/caption.
- **Decision**: `sharp` is now a direct dependency (it was already installed as Next's optional dependency at the same version, so the lockfile only marks it non-optional). `toWebPhoto` (`src/lib/admin/web-photo.ts`, server-only) rotates by EXIF orientation, resizes to at most 1600px wide, encodes WebP at quality 82 and drops metadata; GIFs are kept as-is; if sharp fails to load or decode, the original bytes are stored so the upload still works. Paths are `marketing/YYYY-MM-DD/<slug-from-alt-or-caption>-<8-char id>.webp` (`src/lib/admin/photo-seo.ts`, tested). Website Studio uploads with blank alt text get the caption, else "<spot subject> from The Sweet Fork in Centerville, Utah".
- **Consequences**: smaller files and no location data on the live site. `media_assets.checksum` for assistant uploads stays the SHA-256 of the photo she approved (pre-conversion). Existing photos are unchanged. No Gemini alt-text call was added.

## 2026-12-19 - ADHD Admin Pass: Bug Fixes, Shared Foundations, Fill From a Message, Pickup Pay

- **Status**: Accepted (`claude/admin-adhd-bugs-foundations`).
- **Context**: A read-only ADHD-focused audit of `/admin` found money and live-site traps (completed orders that still owed money disappearing from Awaiting payment, UTC dates reading "yesterday" in the evening, photo thumbnails that went live on tap, page-copy saves overwriting `long_description`, a hard-coded 5-star review label) plus missing shared basics (pending labels, one date format, drafts that survive a reload, readable inputs).
- **Options considered**: per-screen fixes only vs small shared helpers; a DB-backed draft store vs `sessionStorage`; a new pickup-payment endpoint vs composing the existing mark-paid and stage-move actions; letting the AI fill a price vs never inventing one.
- **Decision**:
  - Undo of "Lock Baking" (and any move of a Baking order back to Quoted/Inquiries) now removes the family-calendar event through `deleteOrderGoogleCalendarEvent`, the same path the close action uses. Resolves the earlier open decision.
  - Completed/fulfilled orders with a balance stay in Awaiting payment and read "Collect final payment".
  - Shared helpers: `formatFriendlyDate` (`src/lib/admin/friendly-date.ts`, Mountain time, status-aware), `SubmitButton`, `useSessionDraft` (sessionStorage, this tab only, cleared on success), admin `loading.tsx`/`error.tsx`, and admin-scoped CSS for 16px inputs and readable labels inside `.studio-root` (public forms untouched).
  - The Calendar "Site Booking Banner" pill is removed; the public banner is edited from Website/Settings ("Show on my website now"). Calendar blocks and notes are reminders only and say so. Pausing a block is removed; existing paused blocks can still be removed.
  - The "Studio" dock tab is labelled "Clients" (route unchanged).
  - New Order "Fill from a message": `fillOrderFromMessageAction` (`requireAdmin`, shared assistant limits, `askAiForJson`). Pure parsing in `src/lib/admin/order-from-message.ts`: a total is kept only if that number literally appears in the pasted text, past dates and malformed email/phone are dropped, and the pasted text is never submitted. It only pre-fills the form; nothing saves until Quick add.
  - Board "Paid $X at pickup": `payBalanceAndPickUpAction` composes `markOrderPaidQuickAction` (amount worked out server-side) and `advanceStudioTicketStageAction`; if the move fails the payment is removed. Methods limited to Cash, Venmo, Card. Undo removes the payment, then moves the order back.
  - `is_test` decisions and assistant rows are hidden outside preview deployments.
- **Consequences**: No migration. The Fill helper and the pickup flow count toward the shared assistant limits but log no usage of their own. `formatFriendlyDate` on the client reads today's business date at render, so a page left open past midnight shows yesterday's relative label until it refreshes.

## 2026-12-19 - Board AI Helpers and Phone-First Admin Polish

- **Status**: Accepted (`claude/admin-adhd-polish-gemini-helpers`).
- **Context**: Melissa runs the Board from her phone. Save messages were hidden behind the ticket sheet, one-tap stage moves slid cards off screen with no Undo, and many buttons were under 44px. She also wanted help spotting missing details, drafting replies and matching stray Square invoices, without the AI touching money or sending anything.
- **Options considered**: helpers that run on page load and store results vs on-demand with no storage; loading ticket data again on the server vs validating the fields the Board already shows; letting the AI pick a link target vs suggesting only.
- **Decision**:
  - Three helpers, all on tap only, via `askAiForJson` (Gemini first): `checkMissingDetailsAction`, `draftReplyAction`, `suggestSquareInvoiceMatchAction` in `src/app/admin/(protected)/board-ai-actions.ts`. Each calls `requireAdmin()`, validates input with Zod, checks the shared assistant limits, and logs nothing about the customer. No migration: missing-details results are kept in memory for the visit only.
  - The Board sends the helper a trimmed ticket (first name, event, items, notes, amounts). No phone, email or last name for the first two helpers; the match helper gets names and emails because that is what it compares. Customer text is wrapped in a data tag with angle brackets stripped.
  - Money stays deterministic. The reply prompt receives only amounts already on the ticket, code decides whether the 50% deposit may be mentioned (by stage and payments), and a draft that names any other dollar figure is rejected. Em and en dashes are removed from drafts.
  - Nothing is sent or linked by the AI. A draft only fills the editable Reply box (with "Put my message back"); a match suggestion only shows a "Link to this order" button that calls the existing `linkSquareInvoiceToOrderAction`. Suggested ids outside the list that was sent are dropped.
  - Undo for one-tap stage moves uses `advanceStudioTicketStageAction` and is offered only for inquiry Inquiries→Quoted, order Quoted→Baking and order Baking→Picked Up (`getStageMoveUndoTarget`). An inquiry that became an order gets no Undo. Undo for Clear uses `dismissPickedUpOrderAction({ restore: true })`. Moving an order back now clears `completed_at` / `fulfilled_at`.
  - An unpriced inquiry's card button is "Set price" (opens the Price tab) instead of "Mark Quoted" (`ticketNeedsPrice`).
  - `/admin/orders/new` defaults to Quick add; `?mode=full` shows the long form (`getManualOrderMode`).
  - `.btn-soft` and `.btn-island` minimum height is 2.75rem across `/admin`.
- **Consequences**: Without an AI key the three buttons show "The helper isn't set up yet" and everything else works as before. Helper calls are not logged, so they count against the hourly cap of the other assistants but not the monthly token sum. Undo of "Lock Baking" leaves the calendar entry in place.

## 2026-12-19 - Gemini as the Primary AI Provider, and the Feedback Page

- **Status**: Accepted (`claude/gemini-provider-and-feedback`).
- **Context**: `GEMINI_API_KEY` is set in Netlify for every deploy context. The three assistants called Claude through `src/lib/assistant/claude.ts`. Melissa also needs an easy place in `/admin` to send Brandon bugs, annoyances and ideas, with AI help turning a messy thought into a clear note.
- **Options considered**: a separate helper per assistant vs one shared provider; Gemini fallback on any error vs only when the model is unavailable; enum vs text+check for feedback status; triage limited to the owner role vs any admin.
- **Decision**:
  - Added `@google/genai` (official Google Gen AI SDK). `src/lib/ai/provider.ts` (`server-only`, moved from `src/lib/assistant/claude.ts`) exposes `askAiForJson`, which all assistants and Feedback call. Pure rules live in `src/lib/ai/core.ts` and are unit-tested.
  - Order: `GEMINI_API_KEY` set → Gemini; else `ANTHROPIC_API_KEY` → Claude (unchanged behavior); neither → `not_configured` (unchanged messages, now "Ask Brandon to add the AI key").
  - Gemini model: `GEMINI_MODEL` if it looks like a `gemini-*` id, else `gemini-helium`. If that model answers 404, 503, or a 400 saying the model is not found/supported, the same request is retried once on `gemini-4-hydrogen`. Other errors (bad key, rate limit, timeout, bad schema) do not retry. Both attempts share one 22 s abort deadline and SDK retries are off, so the call still fits Netlify's limit.
  - Structured output uses `responseJsonSchema` with the existing JSON schemas; every reply still goes through each assistant's Zod allowlist. Safety blocks map to `refused`, truncation or bad JSON to `failed`. Thinking tokens count as output tokens for the monthly budget.
  - No thinking-level setting is sent to Gemini (unknown support on Helium/Hydrogen; a wrong value would fail every call). Revisit if latency is a problem.
  - Feedback: `/admin/feedback`, table `app_feedback` (migration `20261220120000_app_feedback.sql`, NOT applied). Same access as `site_change_log`: admins read via RLS, all writes via server actions using the service role after `requireAdmin()`. Status and category are text with checks (no new enum types). Added `is_test` like the other admin logs.
  - "Help me shape this" saves nothing; only "Send to Brandon" / "Send as-is" insert a row. Send as-is fills the title from her first sentence and guesses a category from plain keywords. `source_path` only accepts `/admin...` paths (no query/hash), from `?from=` or the helper's guess.
  - Every submission fires a non-blocking `feedback.submitted` webhook through `postForkyEvent` (same HMAC `X-Hub-Signature-256` signing; event id = feedback id).
  - Entry points: "Feedback" under System in `ADMIN_MORE_NAV_ITEMS`, and "Send feedback" in the account menu (reachable on every admin page on mobile; adds `?from=<current page>`). The `MoreMenuSheet` component is not rendered by the current shell, so the account menu is the working mobile entry.
  - Any admin can change status/reply (role-gating to Brandon was not requested and roles do not identify him).
- **Consequences**: Removing `GEMINI_API_KEY` switches every assistant back to Claude with no code change. Feedback shaping calls are rate-limited by the shared assistant limits but are not logged, so they do not add to the monthly token sum (noted as a shortcut in `feedback/actions.ts`). The migration must be applied before the page can list or save feedback.

## 2026-12-19 - Photo Updates and Tap-to-Talk (PR D)

- **Status**: Accepted (PR D, `claude/photo-and-voice-assistant`, stacked on PR C).
- **Context**: Melissa wants to add or swap website photos from her phone and talk instead of typing. Nothing may reach live storage or rows before Approve; previews must never touch them.
- **Decision**:
  - The photo is never stored before Approve. Propose sends it to Claude (server-side, `ANTHROPIC_MODEL` helper) and logs only its SHA-256, size and type in `site_change_log.attachments`. Approve re-sends the same photo; the server rejects it unless the hash matches, then uploads to the `marketing` bucket and writes `media_assets` / `media_assignments` like the Media screen does.
  - The phone shrinks photos to 2048px JPEG before sending (Netlify's ~6 MB request limit and Claude's image limit), which also fixes rotation and drops GPS/EXIF data. The server caps at 4 MB and decides the type from the file's bytes (JPEG/PNG/WebP only; SVG and anything else refused).
  - Claude may only pick a single-photo spot to replace (home hero, home offering cards, product heroes, About founder photo) or a gallery to add to (Gallery page, product galleries) plus an active gallery category; caption ≤160 and alt text ≤200 characters. Anything else rejects the proposal.
  - Adding to a gallery only writes a page placement when that gallery is already hand-picked; otherwise the category assignment is enough (an empty placement list shows all photos, so adding one would hide the rest).
  - Undo puts back the replaced placements and deletes the new photo and file, unless the photo has been reused since (then it says to use the Media screen).
  - Limits: 10 photo requests per person per hour, on top of the shared assistant limits. Previews dry-run before any upload. Forky event `site_change.photo_published`.
  - No migration: uses `site_change_log.attachments` from PR A.
  - Tap-to-talk uses the browser Web Speech API in both assistants and is hidden where unsupported. `Permissions-Policy` now allows `microphone=(self)` on `/admin/*` only; the public site still blocks it. Chrome sends speech audio to Google for recognition; Safari uses Apple.
- **Consequences**: the photo is uploaded twice over the network (preview and Approve) instead of being staged. Undo deletes the uploaded file.

## 2026-12-18 - "Update details" Assistant for Inquiries and Orders (PR C)

- **Status**: Accepted (PR C, `claude/order-assistant`, stacked on PR B).
- **Context**: Melissa wants to type or dictate quick updates ("Erika confirmed 10 AM pickup", "Close out Maizy, no reply") on any inquiry or order card. Brandon's rules: allowlisted columns only, no deletes, no payments table, no customer messages, no Square, nothing written before Approve, undo, signed Forky ping.
- **Decision**:
  - New table `order_change_log` (migration `20261219120000_order_change_log.sql`, NOT applied). Each row stores the change list shown to her and a `writes` list (table, row, column, before, after) used for Approve and Undo. Admin read only; writes only via server actions.
  - Allowlist (`src/lib/order-assistant/core.ts`): inquiries `event_date`, `event_time`, `delivery_window`, `fulfillment_method`, `internal_summary`, `status`; orders `event_date`, `fulfillment_window`, `fulfillment_method`, `production_notes`, `internal_summary`, `status`; item `flavor_notes` and `design_notes`. Customer-written `additional_notes`, prices, totals, payments and contact details are not editable. One bad field rejects the whole proposal.
  - Status changes, and any note or change that mentions a payment or price, show "Updates admin only, not Square; Forky will check." and need a ticked confirm. Payment/price mentions become a line in "Your notes" for Forky, never a money field.
  - Side effects match the existing edit screens: order status timestamps (`getStatusTransitionPatch`, moved to `src/lib/admin/order-status.ts`), inquiry `archived_at`/`reviewed_at`, and the linked inquiry mirror for main orders.
  - Approve/Undo claim the log row and re-read every touched column first; if anything changed since, nothing is written.
  - Forky events `order_change.applied` and `order_change.undone` (same signature) with entity id/type, before/after, her raw note, confirm reasons, `is_test` and `dry_run`. Deploy previews dry-run and still send the event with `is_test: true`.
  - Shares PR B's Claude helper, limits (the log is counted in the same hourly/monthly budget), preview guard and flow/preview/undo UI.
- **Consequences**: writes are per-row updates, not one transaction. Square, Google Calendar and customer emails are not touched; a date change does not re-push the calendar event.

## 2026-12-18 - "Change my site" Assistant (PR B)

- **Status**: Accepted (PR B, `claude/site-assistant`, stacked on PR A).
- **Context**: Melissa wants to change website copy by typing what she wants. Deploy previews share the production database. Brandon chose: copy only (Terms, Privacy, the inquiry wizard and pricing stay in code), dry run on previews, code requests go to Brandon.
- **Options considered**: raw `fetch` to the Messages API vs the official `@anthropic-ai/sdk`; free-form edits vs a fixed field catalog; a new usage table vs reusing `site_change_log`.
- **Decision**:
  - Added `@anthropic-ai/sdk` (the official SDK; the task needs the Claude API). Model from `ANTHROPIC_MODEL`, default `claude-sonnet-5-5` (Brandon, Dec 18: faster inside Netlify's limit, stretches the $100/month API credit), effort `low`, structured JSON output, no refusal fallback model (Brandon: keep model and cost predictable; a refusal shows "try saying it another way"), 22 s timeout and no retries so it fits Netlify's function limit. `ANTHROPIC_API_KEY` is read only in `src/lib/assistant/claude.ts` (`server-only`).
  - Claude only sees and returns ids from a fixed catalog (`src/lib/site-assistant/core.ts`): content sections, brand tagline/description, contact email/phone/location, the `booking.notice` banner and the `website.page-copy` product fields. Links (`*Href`), SEO, social, product prices and `pricing_rules` are not in it. Any unknown id, bad option, bad email, empty value or over-long value rejects the whole proposal.
  - Hard-coded home-page and How to Order copy moved into `contentSectionDefinitions` with the current text as the fallback, so the site looks the same until something is saved. No migration or seed rows needed; `site_change_log` from PR A logs every request, its tokens, before/after and status.
  - Price: a change to a price field, or copy that contains a dollar amount, needs a ticked confirm and sends Forky `site_change.price_changed`. Code requests are logged `awaiting_brandon` and send `site_change.code_request`.
  - Approve and Undo claim the log row first (`status` guard) and re-read the live values; if anything changed since, nothing is written.
  - Limits: 30 requests per person per hour and a shared monthly token budget (`ASSISTANT_MONTHLY_TOKEN_BUDGET`, default 3,000,000), counted from logged tokens.
  - Shared for PR C: `src/lib/assistant/*` (Claude helper, limits, preview check, result types), `src/lib/preview-guard.ts` (also used by `/api/inquiries` now), `src/lib/forky/webhook.ts` (signed POST, also used by Decisions), and `src/components/admin/assistant/*` (flow, before/after preview, undo).
- **Consequences**: no photo uploads in the assistant yet (the Website screen already does them). Writes are sequential upserts, not one transaction; a mid-way failure marks the row `failed`.

## 2026-12-18 - Decisions Tab: Data Model, Forky Contract, Preview Testing

### Status

Implemented on `claude/decisions-tab` (PR A). Migration `20261218120000_decisions_and_site_change_log.sql` is **not applied**; Brandon applies it to production after review.

### Context

Forky asks Melissa daily questions by email (mailto quick replies). The spec (`decisions-and-claude-helpers-spec`, Dec 18) adds a Decisions tab so she can answer with one tap from the email or the admin app. Deploy previews share the production Supabase database (see 2026-12-03), so preview testing writes to production.

### Options considered

- Test on a Supabase branch database (cost, extra env setup) vs. apply the additive migration to production after review and test with `is_test` rows. Chose the latter (Brandon, Dec 18).
- Database webhooks (`pg_net`) vs. a server-side webhook from the server action. Chose the server action (no extensions).
- Phone navigation: More sheet vs. a fifth dock item. The More sheet component is not mounted anywhere, so Decisions is a fifth dock item with an open-count badge; the dock grid now sizes to its item count.

### Decision

- Tables `decisions`, `decision_events`, `site_change_log`; RLS lets admins read, nobody writes from the browser.
- Writes: `answer_decision`, `undo_decision`, `create_correction` (SECURITY DEFINER, `coalesce(is_admin(), false)` inside, run with the user's session; plain `if not is_admin()` lets a signed-in user with no role through, because `is_admin()` is NULL for them); `record_decision_answer` and `expire_stale_decisions` are service-role only.
- Forky -> app: `/api/internal/decisions` and `/api/internal/site-changes`, bearer `FORKY_INTERNAL_SECRET` (constant-time compare), zod validation, `is_test` filter. Mailto replies are recorded with `answered_via = 'email'`.
- App -> Forky: POST to `FORKY_WEBHOOK_URL` after the save, via `after()`, 5 s timeout, signed `X-Hub-Signature-256: sha256=<hex HMAC-SHA256(raw body, FORKY_WEBHOOK_SECRET)>`. `event_id` (= `decision_events.id`) is the idempotency key; an identical repeat answer creates no event.
- Expiry: earlier of 5 days or end of event day in Mountain Time; applied lazily (no `pg_cron`). Past expiry an answer cannot be given or changed.
- GET never writes; `?pick=` only preselects. Answers save only on Confirm (a POST server action).
- Signed-out taps on `/admin/decisions/*` redirect to `/admin/login?next=...`; `next` is accepted only for `/admin/` paths (`src/lib/admin/safe-next-path.ts`). Sign-in itself is unchanged.
- Contract for Forky: `docs/decisions-forky-api.md`.

### Consequences

- Until the migration is applied, the Board card, dock badge, and Decisions page show nothing (reads fail soft) and the internal API returns 500 for authorized calls. Do not merge before the migration is applied.
- `src/types/supabase.generated.ts` was extended by hand to match the migration; rerun `npm run db:typegen` after applying and commit any diff.
- The internal API rate limit is per function instance (in memory).

## 2026-12-04 - v4 Wizard: Live "Still Needed" Line, Bar-Aware Scrolling, Keyboard-Only Heading Ring

### Status

Implemented on `claude/confident-meitner-ho6ngs` (UI only). The payload, the validators, the analytics events and the submit path are unchanged.

### Context

An automated production test inquiry reported several problems:

- The review step omitted cake tiers, shape and icing.
- The note was cut to one line.
- On phone, the fixed bar covered fields.
- The title landed under the sticky header after Continue.
- A gold ring appeared on the step heading after every step.

The owner also asked for required items to be more visible as customers work, with the Continue bar listing what's left.

### Options Considered

- **Disable Continue until the step is valid.** Rejected: PR #23 uses a tap on Continue to reveal errors and focus the first missing field. A disabled button gives no path to the problem.
- **Show errors live as the customer types.** Rejected: it contradicts "errors are earned".
- **A neutral, single-line "Still needed" hint on the bar, from the same validator Continue runs.** Chosen.
- **For fields under the bar:** add page padding, or set `scroll-padding-bottom`. Padding alone does not stop the browser from scrolling a focused control to the bottom edge. `scroll-padding-bottom` fixes focus, Tab and keyboard navigation for every control.

### Decision

- **"Still needed" line.**
  - Computed from `validateWizardV4Step(currentStep)` and shown in on-screen order.
  - Phrased as guidance (a rose asterisk that matches the required mark), not an error.
  - Always one line, so the bar's height and the content positions don't change.
  - Continue stays enabled.
- **Scrolling.** While the phone bar is fixed, the root gets `scroll-padding-bottom` equal to the bar height + 16px. It is removed on desktop and after submission.
- **Landing.** Step-heading focus uses `preventScroll`.
- **Focus ring.** The heading ring shows only when the last interaction was the keyboard, via a `data-focus-ring` attribute. Other controls keep their normal `focus-visible` rings.
- **Review.**
  - Cake details are shown.
  - The note is shown in full, copied on blur, so typing below the summary never shifts it.
- **Admin record.** Link cards print the address and an external-link icon. Only uploads get a preview area.

### Consequences

- The phone bar is one text line taller (about 28px).
- Unit tests cover the new helpers. e2e covers the line, the ring, the overlap and the landing, and those checks fail against the previous code.
- Safari-specific causes still need one real-iPhone pass.

## 2026-12-04 - Studio Board Ticket Sheet: Overview First, Everything From The Website In One Place

### Status

Implemented and verified locally on `claude/confident-meitner-ho6ngs`. Not merged.

### Context

The owner's wife (who runs the bakery) reported that tapping a Board card opened a sheet where the inquiry was hard to read. Inquiries with a missing detail opened on the reply tab. The details sat in edit boxes that clipped long notes, and the event date field overflowed on iPhone. She was going back to the Netlify notification email to see a submission in one place.

A lifecycle review of the Board (inquiry, quoted, baking, picked up, close out) also found these problems:

- The v4 wizard folds the customer's preferred time, delivery address and allergy note into `additional_notes` lines. The Board never read them, so it flagged "pickup time window needed" and drafted a text asking the customer for something they had already given.
- Saving the sheet wrote every item's flavor and design notes, joined together, into the first item only. With no item design notes, it also copied the customer's free-text notes into that item's design notes.
- The sheet showed the wizard's internal summary ("SF-… submitted from the Start Order wizard … Budget … Signals …") as the pinned kitchen note. The first save turned it into a real pinned note.
- When an untouched web inquiry was priced or locked, the Board copied that same internal summary into `orders.internal_summary`. Square uses that field for the invoice description and the line-item note, so budget and internal "signals" could reach the customer's invoice.
- Saving the sheet overwrote `internal_summary` with a bare item label, which wiped the wizard summary on inquiries and any hand-written order summary.
- Pricing an inquiry turned it into an order with a new ticket id, so the sheet silently closed.
- Un-priced inquiry cards showed the top of the website estimate (for example "$300") as if it were a quote.
- Customer drafts used raw ISO dates ("for 2026-12-23").

### Options Considered

- Restyle the existing edit form only, with bigger text areas.
- Add a read-only Overview tab as the default and keep editing in its own tab. Also fix the data bugs found in the review.
- Change the public submit path to store time, venue and allergy in their own columns.

### Decision

- The sheet always opens on a read-only **Overview** tab. Tabs are now Overview, Price, Reply and Edit. The tab bar stays pinned while scrolling.
- Overview has:
  - A stage-aware **Next step** card: reply, set price, wait for the deposit, lock baking, mark picked up or delivered, record the balance, rental return, thank-you text, clear.
  - An allergy callout.
  - The event, including the customer's preferred time or address with a one-tap confirm.
  - Each item with size, tiers, shape, icing, flavor, design, colors, topper and inspiration.
  - The customer's own notes, colors and inspiration links.
  - Budget, estimate and payments.
  - Tappable contact details, Instagram, how they found us, submitted time and reference.
  - Kitchen notes.
- The Overview is a superset of the Netlify notification email.
- `src/lib/inquiries/wizard-readback.ts` reads the wizard's structured note lines back out (a round-trip test ties it to `wizard-v4-helpers.ts`). A customer-given time or address no longer raises a "needed" flag. Lock Baking still requires it to be confirmed onto the order.
- `saveStudioTicketEditsAction` takes per-item edits (`items[]`) and updates each item row on its own, plus `summaryLabel` for tickets with no items. The wizard's inquiry summary is left intact. The order's `internal_summary` is refreshed from the items only when it was auto-generated, so a hand-written summary is kept.
- The wizard's internal summary is never a kitchen note. `customerSafeSummary()` keeps it off Square: the bridge, the copy-for-Square text, the invoice description and the line-item note.
- The sheet follows an inquiry to its new order ticket instead of closing.
- Un-priced cards show the estimate range labeled "Estimate".
- An allergy badge shows on cards.
- Board drafts say "Wednesday, December 23".
- The public submit path was not changed.

### Consequences

- The Board query selects a few more inquiry and item columns.
- Inspiration links load in a separate `inquiry_assets` query. If that query fails, only the links are hidden.
- Existing orders that already carry the wizard text in `internal_summary` stop sending it to Square on the next push. Their stored value only changes on the next sheet save.
- Pinned notes created earlier from the wizard summary stay as they are.
- Storing time, venue and allergy in their own columns at submit time remains a possible follow-up.
## 2026-12-04 - v4 Inquiry Wizard Polish Pass: Fixed Action Bar, Earned Errors, One-Tap Send

### Status

Implemented on `claude/kind-heisenberg-y5vgsn` (UI only). The payload, the validators, the analytics event names and parameters, and the protected submit files are unchanged.

### Context

Phone testing found four problems that could lose a lead:

- The Back/Continue/Send bar switched between fixed and inline when a field gained or lost focus, so a tap on Send could land on a moving bar and be lost.
- Errors appeared all at once, both in a top alert and under the fields, and moved the page.
- Step changes could land with the tracker hidden under the sticky header.
- Labels, small text and selected states were inconsistent.

### Decision

- **Action bar.** It renders outside the `overflow-hidden` card. On phone it is always `position: fixed`, and `visualViewport` lifts it above the on-screen keyboard. While a pointer is down on the bar its position is frozen until the click lands. Its height is published as `--v4-action-bar-height`, and the slim `/start-order` footer reserves that space. On desktop the bar is sticky at the bottom of the form column.
- **Errors are earned.** Validator messages stay raw in the `errors` state, so GA error codes from `getInquiryValidationErrorCode` do not change. A separate `revealedErrorKeys` set decides what is shown:
  - A field's error is revealed on blur, once that field has a value.
  - All of a step's errors are revealed on a Continue/Send attempt.
  - Errors for invalid saved values are revealed on draft restore.
  - Customer-facing copy is remapped only at display time (`getV4ErrorDisplayMessage` in the v4 helpers).
  - The top `StepAlert` is gone. A failed attempt scrolls the first invalid field below the sticky header and focuses it.
  - Blur errors are announced once through a single polite live region.
  - On step 1, the error takes the intro line's place.
- **Send.** The pending state is set synchronously at the start of the click and guarded by a ref. Send stays enabled and reads "Sending...".
- **Landing.** A step change scrolls the wizard top to just below the measured sticky-header height and focuses the step heading. On desktop, `/start-order` slides the header's utility row away after scrolling, using a transform so content does not shift.
- **Labels and states.**
  - v4-local sentence-case 14px labels and a lowercase "(optional)" mark; the shared `Label` is unchanged.
  - No v4 text under 13px.
  - Every selected chip or card is a dark fill with a check and `aria-pressed`.
- **Review.** It comes first on step 5, with labelled lines and an Edit control for contact. Contact values in the review stay on one line, so the summary never grows while the customer types below it.
- **Tests.** `@playwright/test` (devDependency only) with `npm run test:e2e`. It covers the bar, layout shift, landing and single-send checks at 390x844 and 1280x800, against a local mock of the menu tables. Every `/api/inquiries` call is intercepted.

### Options Considered

- **Remap error messages inside the validators.** Rejected: it would change GA validation error codes and touch protected files.
- **Hide the bar while the keyboard is open.** Rejected in favor of lifting it with `visualViewport`, so Send stays reachable.
- **Shrink the header height on scroll.** Rejected: changing a sticky element's height shifts content. A transform does not.

### Consequences

Rollback is reverting the merge commit. The e2e suite needs a local `next dev`; it is not part of `npm test` or the Netlify build.

## 2026-12-04 - Slim Footer On The v4 Inquiry Wizard And Clearer Color Wording

### Status

Implemented on `claude/kind-heisenberg-y5vgsn` in response to owner feedback from a live phone test.

### Context

On mobile, customers scrolled past the fixed Back/Continue bar into the full site footer at every step. Step 3 ("Different colors for this item") and step 4 ("Color palette") also read as the same question, and the owner was unsure which one covered finishes.

### Decision

- **Footer:** when v4 is enabled, `/start-order` renders a slim footer instead of the full one. It shows the brand and location plus Terms and Privacy. The Terms and Privacy links are kept on purpose, so the policies stay one tap away from a form that collects contact details. On mobile it reserves room for the fixed action bar, and the wizard's own extra bottom padding was removed. Every other route keeps the full footer.
- **Wording:** both color controls are colors, and neither is about finishes. They now read differently:
  - Step 4 is "Colors for your whole order".
  - Step 3 is "Colors for this item only", with help text pointing to the whole-order step.
  - Finishes stay in step 3 under "Tiers, shape and icing". The select is labeled "Icing and finish": buttercream, fondant, textured, painted, mixed.
- **Fondant:** the owner confirmed that fondant is offered. It was already an icing option, so nothing changed there.

### Consequences

The full footer, contact links and Instagram are hidden only on the v4 wizard route. The site header still gives full navigation.

## 2026-12-04 - Inquiry Wizard v4 Accuracy, Voice, And Conversion Fixes (Owner-Directed)

### Status

Implemented and verified on `claude/kind-heisenberg-y5vgsn`. The owner authorized the commit, the push and the merge to `main` through a PR. v4 is live, so the change ships directly; the rollback path is the existing `NEXT_PUBLIC_INQUIRY_WIZARD_V4` flag (set it off to return to v3) or a revert of the merge commit.

### Context

A review of the live v4 inquiry wizard found copy and rules that did not match the website or the owner's actual policies:

- The wizard enforced a 20-serving wedding minimum that the business does not have.
- Lead times were inconsistent ("1-2 weeks" in places).
- The wizard spoke about the owner in third person ("Melissa will...").
- The dietary chips implied gluten-free and nut-free options that the shared-kitchen allergen policy cannot promise.
- The Instagram field had been removed.
- The dessert cards used hard-coded price facts instead of the live catalog.

### Options Considered

- Patch the copy only and keep the existing rules.
- Change the rules and copy in v4 only, and leave the server schema untouched.
- Align the client rules, the server schema and the shared site copy with the owner's stated policies, and keep v3 functional as the rollback target.

### Decision

The owner's policies, recorded as given:

- **Notice:** every product needs at least 2 weeks notice, and wedding cakes 4 to 6 weeks. Site copy, the pricing matrix lead times and the wizard notices now all say this. A date under 2 weeks is presented as a rush order (availability-dependent, rush fee up to 25%), never blocked.
- **Weddings:** there is no wedding serving minimum. The server schema's `weddingServings` minimum is now 1 (was 20). The **$300 wedding price minimum** is surfaced instead:
  - on the dessert card,
  - in the customize-step help,
  - as budget guidance when the selected budget range sits below it ("Wedding cakes start at $300. I'll still review your request...").
- **No customer-facing batch maximum.** The schema keeps technical ceilings only, as abuse and overflow guards (`MAX_ORDER_ITEM_COUNT` and `MAX_GUEST_COUNT` = 10,000 in `inquiry-limits.ts`). Above the ceiling, the wizard asks the customer to put the full number in their notes. The 1-dozen minimum for cupcakes, cookies and macarons stays.
- **Voice:** customer-facing v4 copy is first person ("I review...", "I'll reply..."). The only "Melissa" left is the customer's own "Hello Melissa," greeting in the email-fallback draft. v3 copy is unchanged; it is the rollback target only.
- **Dietary chips replaced** by:
  - the shared allergen disclosure (`bakeryAllergenDisclosure`),
  - an optional free-text "Allergies or ingredient notes" field, composed into `additionalNotes` as `Allergy or ingredient notes: ...`.

  Legacy `Dietary needs: ...` lines from saved drafts are read into the new field. Admin intake review still flags both prefixes for the allergen follow-up.
- **Instagram restored** as an optional review-step field. This supersedes the 2026-12-03 v4 decision to drop it. Normalization matches v3 (a profile URL becomes `@handle`; blank becomes null).
- **Live catalog on dessert cards:** product names, starting prices and the custom-cake pricing rule come from the live catalog (`product_prices.notes`), with the site-content pricing matrix as fallback.

### Consequences

- The no-serving-minimum change also relaxes server validation for v3 wedding submissions. This is intended, because the owner policy applies to every form.
- No database schema, API route, Netlify Forms field or GA4 event changed. The new logistics line reuses `additionalNotes`.
- If the owner later sets a real batch maximum, raise it in `inquiry-limits.ts` and in the copy, not as a hidden schema rule.

## 2026-12-03 - /start-order Inquiry Wizard v4 Redesign (Phase 1 + Phase 1B Behind Flag)

### Status

Implemented and verified locally on branch `antigravity/start-order-wizard-v4` (branched from `main` at `9827bb5`); committed, pushed, and opened as a PR to `main` with owner authorization — not merged. Default feature flag is OFF (`NEXT_PUBLIC_INQUIRY_WIZARD_V4=false`/unset); Stage 1 merge keeps v3 live, Stage 2 owner flag flip activates v4.

### Context

Following the Step 1 mobile compaction pass, we planned a fuller mobile-first `/start-order` inquiry wizard redesign (v4, Phase 1 + approved Phase 1B) that leads with `Select Desserts` first, streamlines per-item customization and style/inspiration capture, captures key logistics (preferred time window, delivery address/venue when Delivery is selected, and optional dietary chips) without changing Supabase schemas, API routes, validation schemas, Netlify Forms fields, or GA4 event/conversion definitions, and supports instant front-end rollback if needed.

### Options Considered

- Replace `src/components/inquiry/start-order-wizard.tsx` in place and unconditionally bump `INQUIRY_FORM_VERSION` to `"inquiry_wizard_v4"`.
- Add new Supabase columns and API schema fields for Phase 1B logistics immediately in Phase 1.
- Ship `StartOrderWizardV4` alongside intact v3 `StartOrderWizard` behind `NEXT_PUBLIC_INQUIRY_WIZARD_V4` (default off), resolve `INQUIRY_FORM_VERSION` dynamically from the same flag without touching `emitGenerateLeadAfterPersistence`, compose Phase 1B logistics into existing `additionalNotes` via one shared helper, and defer any schema/Phase 2 work until at least 2 weeks post-launch.

### Decision

1. **Feature-Flagged Side-by-Side Rollout & Instant Rollback**: Gate `StartOrderWizardV4` (and `/start-order` chrome suppression in `site-header.tsx` and `back-to-top-button.tsx`) behind `NEXT_PUBLIC_INQUIRY_WIZARD_V4 === "true"` via `src/lib/inquiries/wizard-flag.ts` (default off, documented in `.env.example`). Keep v3 `src/components/inquiry/start-order-wizard.tsx` completely untouched so flipping the env var back to `false` restores v3 immediately.
2. **GA4 Analytics Parity Without Touching `emitGenerateLeadAfterPersistence`**: Resolve `INQUIRY_FORM_VERSION` in `src/lib/analytics/events.ts` to `"inquiry_wizard_v4"` when `NEXT_PUBLIC_INQUIRY_WIZARD_V4 === "true"` and `"inquiry_wizard_v3"` otherwise, keeping `emitGenerateLeadAfterPersistence` byte-for-byte untouched and preserving all GA4 key event rules, event names (`inquiry_started`, `inquiry_step_viewed`, `inquiry_step_completed`, `generate_lead`, etc.), step IDs, and param keys identically. Add a launch-day GA4 annotation `"Inquiry wizard v4 launch"` in `America/Denver` when flipping the flag live.
3. **Phase 1B Logistics Composed Into `additionalNotes` (Zero Backend/Schema Edits)**: Compose optional preferred time window (`Preferred time: ...`), delivery address or venue (`Delivery address or venue: ...`, emitted only when `fulfillmentMethod === "delivery"`), and dietary chips (`Dietary needs: ...`) plus any optional free-text note into the existing `additionalNotes` field via one shared helper (`composeAdditionalNotes` / `parseAdditionalNotesToLogistics` in `src/components/inquiry/wizard-v4-helpers.ts`). Omit the `Dietary needs:` line completely when no dietary needs are selected so `ALLERGEN_MENTION_PATTERN` (which matches bare `dietary`) produces zero false allergen disclosures. Preserve `src/lib/validations/inquiry.ts`, `src/lib/inquiries/submit.ts`, `src/lib/inquiries/client-submit.ts`, `public/__forms.html`, and `supabase/migrations/` completely untouched.
4. **Form Defaults, Field Hygiene & Draft Persistence**:
   - Retain `budgetFlexibility` as one compact row defaulted to `"moderate"` (`grid-cols-1` on narrow mobile for full note readability, 1-row `sm:grid-cols-3` on desktop), satisfying `inquirySchema`'s required enum without hiding user control.
   - Default `preferredContact` to `"text"` in v4 initial state only (audited all `src/` consumers: zero auto-sends or email-only assumptions exist).
   - Remove `instagramHandle` from the v4 UI (submitted as `undefined`; verified & unit-tested identical to v3 untouched `undefined` and v3 cleared `""`/whitespace -> `undefined` after `normalizeInquiryFormValues` -> `null` in `inquiries.instagram_handle` via `submit.ts:190` and omitted from all 16 frozen Netlify Form fields).
   - Do not add file upload controls (keep photos reminder copy on Step 4 and confirmation view); fix the inspiration-links-disabled fallback bug so disabled links omit `inspirationLinks` cleanly and keep fallback guidance accessible; keep `mailto:` fallback strictly gated to `submissionAvailable === false` (mutually exclusive with server submit/dry-run, zero `generate_lead`).
   - Persist drafts in `localStorage` under schema v2 (`sweet-fork:start-order:draft:v2`) with a 14-day TTL and one-time migration from legacy `sessionStorage` draft v1; clear both v2 and legacy v1 storage on confirmed submit, preview dry-run submit, Start over, and empty state (with persist effect guarded against post-submit re-writes).
5. **Fail-Closed Preview Dry-Run Submit Guard (Item 4 + Item A), Preview GA4 Debug Mode (Item 5), Monthly GA v3+v4 Report Split (Item B), & Backup/Housekeeping (Item 0 + Item C)**:
   - Because Netlify deploy previews share the live production Supabase database (`renjsmdsrzjnppqpaoaa.supabase.co`), guard `POST /api/inquiries` in `src/app/api/inquiries/route.ts` (exporting only `POST`) with a fail-closed 3-signal preview check: trigger preview dry-run if ANY holds — (1) `process.env.CONTEXT` is `"deploy-preview"` / `"branch-deploy"`, (2) literal `process.env.NEXT_PUBLIC_DEPLOY_CONTEXT` (inlined at build time in preview bundles) is `"deploy-preview"` / `"branch-deploy"`, or (3) `x-forwarded-host`, `host`, or `new URL(request.url).hostname` ends with `.netlify.app`. Unless `ALLOW_PREVIEW_INQUIRY_WRITES === "true"` (never set in repo config files), preview requests return HTTP `200` `{ persisted: false, previewDryRun: true, referenceCode: "SF-PREVIEW-DRYRUN" }` (`Cache-Control: no-store`, no `inquiryId`, `0` Supabase/email/Netlify bridge calls, `0` `generate_lead`), verified by 11/11 tests in `src/app/api/inquiries/route.test.ts` plus compiled preview vs. production server bundle proofs. Production (`thesweetfork.com` with no preview signals) executes the exact existing code path with byte-identical responses. Handle the dry-run response strictly inside `submitWizardV4InquiryRequest` in `src/components/inquiry/wizard-v4-helpers.ts` (keeping `src/lib/inquiries/client-submit.ts` untouched) and display a calm amber preview-mode notice on the confirmation view.
   - Enable GA4 preview debugging strictly on Netlify preview/branch deploys via `[context.deploy-preview.environment]` and `[context.branch-deploy.environment]` in `netlify.toml` (`NEXT_PUBLIC_DEPLOY_CONTEXT` + `NEXT_PUBLIC_GA_DEBUG_MODE = "true"`) paired with a `*.netlify.app` hostname gate in `src/lib/analytics/events.ts`, `src/components/analytics/ga4-provider.tsx`, and `src/lib/analytics/client.ts` so preview traffic emits `debug_mode: true, traffic_type: 'internal'` while production (`thesweetfork.com`) remains byte-for-byte unchanged and cannot ever activate preview debug mode.
   - Update `scripts/analytics/monthly-performance-report.mjs` (Item B) so verified `generate_lead` totals count both `inquiry_wizard_v3` and `inquiry_wizard_v4` (`verifiedInquiryFormVersions`, retaining the `verifiedInquiryFormVersion = "inquiry_wizard_v3"` export) with a per-version split (`leadSummary.byVersion`, `verifiedLeadByVersion`, and `Verified generate_lead by form version` table) whenever non-v3 verified events are present, while keeping v3-only months **byte-for-byte identical** in both markdown and JSON output (verified by 27/27 tests in `scripts/analytics/toolkit.test.mjs` and `scripts/search-console/toolkit.test.mjs`).
   - Pre-flight DB backup & housekeeping (Item 0 + Item C): Brandon decided to skip `pg_dump`; the backup of record is the 2026-12-03 20:35 MT read-only JSON snapshot plus pre-deploy/pre-launch row-count checks saved to gitignored `db-backups/<YYYY-MM-DD_HHMM>/row-counts.txt` (`db-backups/2026-12-03_2120/row-counts.txt` verified 100% match to baseline; `db-backups/` added to `.gitignore` and kept unstaged, and `supabase/.temp/cli-latest` restored cleanly). Only one labeled live production test inquiry (`TEST - Sweet Fork Wizard v4`, Spec 11.4) is approved, gated on Brandon's preview review and warning Forky/Whisk before submitting, followed by archiving the test record in `/admin`.
6. **Pre-merge fixes & Two-Stage `main` Rollout**:
   - Preview dry-run confirmation banner copy is fixed verbatim as `Preview test only. This inquiry was NOT sent to The Sweet Fork.` (source-contract tested).
   - The production default Netlify address `sweet-fork-v2.netlify.app` (previously `HTTP/2 200` over HTTPS) now 301-redirects to `https://thesweetfork.com/:splat` via two host-specific `[[redirects]]` blocks (`https://` and `http://`, `force = true`) in `netlify.toml`, so the `.netlify.app` preview guard can never silently dry-run real customer inquiries on the production default host. No wildcard `*.netlify.app` rule is used, so `deploy-preview-*--sweet-fork-v2.netlify.app` and `<branch>--sweet-fork-v2.netlify.app` remain reachable (test-guarded in `src/lib/public-seo.test.ts`).
   - Rollout is two-stage: **Stage 1** merges to `main` with `NEXT_PUBLIC_INQUIRY_WIZARD_V4` unset/OFF (v3 stays live, `INQUIRY_FORM_VERSION === "inquiry_wizard_v3"`); **Stage 2** is a later owner-run flag flip in Netlify production env vars plus redeploy, after preview QA and the single labeled production test inquiry. `ALLOW_PREVIEW_INQUIRY_WRITES` stays unset everywhere.

### Consequences

- Flag-off builds remain behaviorally identical to production v3 (`INQUIRY_FORM_VERSION === "inquiry_wizard_v3"`), enabling safe merge-to-main before live activation and zero-code rollback.
- Flag-on builds inline `"inquiry_wizard_v4"` cleanly with zero `v3` leakage, strictly subset-checked against v3's 7 GA4 event names and param keys, and Whisk receives Phase 1B time window, delivery address/venue, and dietary lines automatically via the existing Netlify Forms `notes` field.
- Deploy preview and branch deploy submissions fail closed to dry-run by default across all 3 signals (`CONTEXT`, build-inlined `NEXT_PUBLIC_DEPLOY_CONTEXT`, and `.netlify.app` host) without touching production Supabase rows, triggering emails, or inflating GA4 `generate_lead` conversions, while preview GA4 events remain inspectable in DebugView tagged as internal traffic.
- Monthly GA performance reporting continues counting verified leads cleanly across the v3 -> v4 transition (with per-version split) without altering historical v3-only report outputs.
- Zero database migrations, zero new npm dependencies, and zero modifications to forbidden validation/persistence/v3/conversion files (`inquiry.ts`, `client-submit.ts`, `submit.ts`, `start-order-wizard.tsx`, `public/__forms.html`, `emitGenerateLeadAfterPersistence`, `supabase/`).
- Studio Board's `buildFallbackIntakeReview` still inspects DB columns rather than `additional_notes`; any structured DB column migration for Phase 1B fields is deferred to Phase 2 (minimum 2 weeks post-launch, requiring explicit owner approval).

## 2026-12-03 - Apex HTTPS Edge Redirects, Root Canonical Trailing-Slash Alignment, HSTS `includeSubDomains`, And Step 1 Mobile Compaction

### Status

Accepted by explicit owner authorization on branch `antigravity/seo-redirects-step1-mobile` (PR against `main`).

### Context

Search Console and mobile conversion review surfaced three focused public-site opportunities: (1) product and homepage meta titles/descriptions lacked consistent starting-price / made-to-order positioning and quote CTAs, and `/pricing` used "investment guide" jargon; (2) non-canonical `http://` / `www.` variants could hit Next.js middleware before redirecting or emit multi-hop redirects on trailing-slash URLs, HSTS omitted `includeSubDomains`, and `sitemap.xml` emitted `https://thesweetfork.com/` while Next.js rendered `<link rel="canonical" href="https://thesweetfork.com">`; (3) `/start-order` Step 1 pushed the first input below the `844px` mobile fold (`919px`) and stretched to `2,868px` due to stacked header chrome, a redundant intro card, 7 tall budget cards, and 3 expanded budget-flexibility cards.

### Options Considered

- Leave `www`/HTTP redirects solely in `next.config.ts` and change Next.js `trailingSlash` globally.
- Move Budget flexibility to Step 5 (Review) vs. keeping it on Step 1 behind a compact disclosure.
- Add Netlify edge 301 redirects, build middleware 308 redirects against `https://thesweetfork.com`, align `buildCanonicalUrl("/")` with Next.js's no-trailing-slash root canonical (`https://thesweetfork.com`), upgrade HSTS to `max-age=31536000; includeSubDomains`, and compact Step 1 purely via visual/layout refinements while keeping Budget flexibility on Step 1 behind a disclosure defaulted to `moderate`.

### Decision

1. Tighten `title` and `description` across `/`, `/custom-cakes`, `/sugar-cookies`, `/cupcakes`, `/macarons`, `/wedding-cakes`, `/diy-kits`, and `/pricing` (syncing `routeTitleOverrides["/pricing"]` in `src/lib/seo.ts`) to lead with product, starting price / made-to-order pre-order positioning, and `Request a quote.` without claiming walk-in hours or off-menu items.
2. Add explicit one-hop `301` (`force = true`) redirects in `netlify.toml` for `http://www.thesweetfork.com/*`, `https://www.thesweetfork.com/*`, and `http://thesweetfork.com/*` -> `https://thesweetfork.com/:splat`, keep the `next.config.ts` `www` fallback redirect, update HSTS to `max-age=31536000; includeSubDomains`, build `src/middleware.ts` 308 trailing-slash redirects against `canonicalSiteUrl` via `buildCanonicalTrailingSlashRedirectUrl()`, and align `buildCanonicalUrl("/")` + `buildRootMetadata()` to emit `https://thesweetfork.com` so homepage canonical, `og:url`, and `sitemap.xml` match identically.
3. Reduce `/start-order` Step 1 mobile height (`firstInputTopY` `919px -> 463px`, wizard card height `2,868px -> 1,520px` at `390x844`) by surfacing mobile reassurance (`Takes ~2 minutes · 5 short steps`), compacting mobile step chrome, hiding the redundant Step 1 intro card on `< sm`, labeling `Guest count (optional)`, converting Budget range to a compact chip grid with a single selected-option note, and tucking Budget flexibility behind a compact disclosure defaulted to `moderate`. Preserve all 5 steps, payload contracts, validation schemas, admin behavior, and GA4 events unchanged.

### Consequences

- Single-hop apex HTTPS normalization happens at Netlify's edge before Next.js middleware executes, and middleware trailing-slash redirects never emit non-canonical `http://` or `www.` intermediate hops.
- Homepage `<link rel="canonical">`, `og:url`, and `sitemap.xml` all emit the exact same root URL (`https://thesweetfork.com`).
- No Supabase schema, inquiry API contract, validation rule, admin screen, or GA4 event name/version changes.

## 2026-11-28 - Studio Admin Hardening Suite: Idempotent Square Sync, Multi-Order Inquiries, Signed Refunds/Tips, Rentals, Net Collected Revenue, And SECURITY DEFINER Grant Tightening

### Status

Implemented on branch `antigravity/studio-admin-hardening-suite` for owner PR review (migrations written as new idempotent SQL files, not yet applied to production).

### Context

A comprehensive admin audit identified critical operational and data-integrity gaps affecting Melissa's phone-first workflow: Square sync re-added refunded payments via delta math; `"On Skylight"` showed false positives without Google Calendar event IDs and used hardcoded `17:00Z` timestamps; Lock Baking fell back to `estimated_max`; inquiries were constrained to a single order (preventing tasting/rental orders alongside main orders); server actions silently ignored Supabase errors; closing/completing lacked delivery wording, balance warnings, close reasons, and deposit/Square/Calendar cleanup; payments lacked `tip` and negative-amount `refund` semantics; unmatched manual Square invoices were silently skipped; capacity/calendar missed `in-production` or included `cancelled` orders; order/inquiry details drifted; reports summed `orders.total_amount` and `estimated_max`; and `SECURITY DEFINER` helpers retained broad `EXECUTE` grants while internal `inquiry.submitted.web` logs piled up as `pending`.

### Options Considered

- Patch only UI symptoms without schema constraints.
- Implement additive, idempotent Supabase migrations with strict database invariants paired with pure, unit-tested business logic and mobile-friendly inline UI workflows.

### Decision

1. **Idempotent Square Payment Sync (`20261128180000_square_payment_idempotency.sql`)**: Record each Square payment strictly by its Square tender/payment ID (`sq-pay:<id>`, fallback `sq-req:<invoiceId>:<uid>`) backed by a unique partial index on `(provider_name, provider_intent_id)`. Never infer payments from balance deltas, always store Square's `paid_at`, and flag orders containing refunds (`metadata.squareSyncNeedsReview`) for manual review instead of auto-adjusting.
2. **Accurate Skylight / Google Calendar Sync**: Base `"On Skylight"` strictly on `[gcal:<id>]` markers in `calendar_entries.notes`, convert pickup/delivery windows in `America/Denver` (`buildOrderCalendarTimestamps`), and invoke `pushOrderToGoogleCalendar` automatically on Lock Baking and Square promotion.
3. **Multi-Order Inquiries & Tasting Credits (`20261128181000_order_kind_and_credits.sql`)**: Add `order_kind` (`main`, `tasting`, `rental`, `other`) with a partial unique index limiting only active `main` orders to one per inquiry (`orders_one_main_per_inquiry_idx`), keep inquiries visible on the Board until an active `main` order exists, and support `credit_toward_order_id` + `credit_amount` to apply tasting payments toward a later main order.
4. **Signed Refunds, Separate Tips & Rentals (`20261128182000_payments_tip_refund_and_rentals.sql`)**: Add `tip` to `payment_type`, `venmo`/`check` to `payment_method`, enforce signed amounts (`payments_amount_signed_by_type` where `refund < 0` and all other types `> 0`) with idempotent backfill of legacy positive refunds, and add rental tracking columns (`rental_item`, `rental_deposit_amount`, `rental_return_by`, `rental_returned`) to `orders`.
5. **Unmatched Square Invoices & Daily Scheduled Sync**: Persist unmatched active Square invoices in `site_settings` (`square.unmatched-invoices`) for 1-tap Create/Link on the Board, and add a fail-closed `/api/cron/square-sync` route (`CRON_SECRET` Bearer auth) invoked daily by `netlify/functions/daily-square-sync.mts`.
6. **Actual Net Collected Revenue & Honest Pipeline Estimates**: Calculate Reports and Studio revenue strictly from recorded payments minus refunds (with tips tracked separately) and replace sum-of-max pending value with estimate ranges or finalized quoted order totals.
7. **Notification Log & `SECURITY DEFINER` Hardening (`20261128183000_cleanup_notifications_and_security_definer_grants.sql`)**: Record new internal `inquiry.submitted.web` logs as `sent` (and mark legacy `pending` ones `skipped`), revoke `EXECUTE` on `public.current_admin_role()` from `public, anon, authenticated` (invoked only inside `SECURITY DEFINER` `is_admin()`/`is_owner()`), revoke `EXECUTE` on `is_admin()` and `is_owner()` from `public, anon` while preserving `authenticated` for RLS policies, and safely revoke `EXECUTE` on `public.rls_auto_enable()` from `public, anon, authenticated`.

### Consequences

- All four new migrations are additive and idempotent, preserving existing migrations and live data integrity.
- **Live-data blocker follow-up (`c05484e`..`4627a11`):** Migration `20261128180000` normalizes `provider_name` casing and repairs shared legacy order-ID keys before creating the case-insensitive unique partial index `(lower(provider_name), provider_intent_id) WHERE provider_intent_id IS NOT NULL`; migration `20261128182000` drops `payments_amount_positive` before negating refund rows; all payment math is unified in `src/lib/admin/order-payments.ts` (excluding `status = 'refunded'` on non-refund rows and updating order net `discount_amount`/`total_amount` on refunds); Square sync adopts legacy `reference_code`/`squareOrderId` rows, enforces a principal-total guard, and splits tender tips into `sq-tip:<id>`; Board and Order Detail catch missing-column errors gracefully instead of failing silently or 500ing; and `scripts/studio/repair-square-payments.mjs` provides a Square-verified, dry-run-by-default data repair step.
- Operators **must apply the four migrations BEFORE merging PR #18 into `main`** (Netlify auto-deploys `main`), following the 8-step run order in `HANDOFF.md` and PR #18.

## 2026-11-28 - Google Places API (New) Review Sync And Calendar Month Grid Isolation

### Status

Accepted by explicit owner authorization on branch `antigravity/studio-places-and-calendar-polish`.

### Context

Google's GBP Management API access form automatically rejected The Sweet Fork's single-location small business application. Additionally, expanding `Month Capacity Grid & Prep Shadows` inside `/admin/calendar` revealed two UI defects: the outer `<details className="group">` wrapper triggered `group-hover:block` on all 30 day `DayCapacityTooltip` cards simultaneously, and `min-w-[70rem]` clipped Saturday inside the padded desktop container.

### Decision

1. Support **Google Places API (New)** (`GOOGLE_PLACES_API_KEY` + `GOOGLE_PLACES_PLACE_ID`) as a first-class, zero-approval sync provider in `src/lib/admin/gbp-reviews.ts` while preserving existing GBP OAuth compatibility and historical imported reviews. Automatically derive the direct Google review composer link (`https://search.google.com/local/writereview?placeid=...`) when `GBP_REVIEW_REQUEST_URL` is not explicitly set.
2. Isolate the `<details>` disclosure group (`group/grid`) from individual calendar day cells (`group/day`), gate hover tooltips to `md:group-hover/day:block md:group-focus-visible/day:block` (avoiding sticky touch tooltips on mobile), and remove the mismatched `min-w-[70rem]` wrapper so the 7-column desktop grid aligns cleanly with weekday headers without Saturday overflow.

### Consequences

- Ongoing Google review sync works immediately on production Netlify within Google's free monthly Places tier (`$0/mo`) without waiting on GBP API approval.
- Expanded Month Capacity Grid renders cleanly on desktop, iPad, and mobile without tooltip collisions or horizontal clipping.

## 2026-11-27 - Sweet Fork Studio Spatial Admin Overhaul, Square/Skylight/GBP Integrations, And Hydrogen Automation

### Status

Accepted by explicit owner authorization on branch `antigravity/studio-admin-overhaul`. Implemented and verified locally; all changes remain unstaged with no commit, push, or deployment.

### Context

The legacy `/admin` workspace spanned 16 routes with boxy editorial/serif chrome and high operational friction, causing the owner to fall back to paper order tracking and leaving quoted inquiries disconnected from confirmed orders. The owner authorized an in-place overhaul using existing Next.js, Supabase, and Netlify infrastructure with zero backup projects and zero new paid subscriptions, moving completely away from the legacy admin aesthetic while keeping only the main site's color palette and official logos.

### Options Considered

- Incremental cosmetic polish on the existing 16-route admin shell.
- Separate standalone admin app or paid third-party bakery SaaS subscription.
- In-place Spatial Atelier UI overhaul consolidating daily operations into 4 tabs (`Board`, `Calendar`, `Website`, `Studio`) with zero-subscription Square Free API, Google Calendar → Skylight sync, GBP Reviews API, and local Hydrogen (`--model=flash_lite`) automation.

### Decision

1. **Spatial Atelier UI Scoped Strictly to `/admin`**: Load `Figtree` and `Fira Code` via `src/app/admin/layout.tsx` + `src/app/admin/studio-theme.css` (Porcelain Light and Velvet Espresso Dark modes, machined Cake-Fork squircle emblem `/brand/mark-gold.png`, floating translucent capsule dock, Apple-Wallet-style order passes, and Home Screen PWA `src/app/manifest.ts`). Preserve the public `(site)` routes' editorial `Cormorant Garamond` / `Inter` styling untouched.
2. **4-Tab Consolidation Without Patronizing Labels**: Consolidate primary admin navigation into `Board` (`/admin`), `Calendar` (`/admin/calendar`), `Website` (`/admin/website`), and `Studio` (`/admin/studio`), mapping all legacy sub-routes cleanly and tucking admin users, delivery logs, reports, and quote calibration into a quiet `<details>` `System & Access` footer in `Studio` (no "Simple Mode" toggle).
3. **Two-Way Square Free-Tier (`$0/mo`) Integration**: Implement zero-dependency Square REST v2 `DRAFT` invoice push (`50% DEPOSIT` + `BALANCE` split) and fail-closed HMAC-SHA256 webhook sync at `src/app/api/webhooks/square/route.ts` with idempotent `payments` recording and automatic promotion onto the Baking schedule. Fix partial-deposit math in `src/lib/admin/order-payments.ts` (require full `deposit_due_amount` before `"deposit-paid"`) and suppress `"overdue"` labels on completed/cancelled orders in `src/lib/admin/order-list-view.ts`.
4. **Google Calendar ↔ Skylight Sync + Deterministic Intake Review + Local Hydrogen**: Add instant Layer-1 intake review metadata (`metadata.intakeReview`) on `/start-order` submission in `src/lib/inquiries/submit.ts` with 1-tap `sms:` / `mailto:` drafts; add zero-dependency RS256 service-account Google Calendar REST v3 sync and handwritten dynamic title reconciliation (`[gcal:<id>]` marker in `calendar_entries.notes`, zero DB migration); and add a dry-run-by-default local Hydrogen CLI (`scripts/studio/hydrogen-sync.mjs`) using `agentapi new-conversation --model=flash_lite`. Keep `CAL-9` strictly on hold (no public `/start-order` availability coupling).
5. **Bento Website Showcase Editor, GBP Reviews & Boutique CRM**: Fix empty product page showcases in `src/lib/site/marketing.ts` by backfilling category-matched `gallery.grid` items after hero deduplication; collapse `/admin/media` warning banners into a single `<details>` disclosure; add GBP `accounts.locations.reviews.list` sync + JSON import bridge + CRM client/order linking (`src/lib/admin/gbp-reviews.ts`); and unify client flavor memory, orders, Square invoices, and Google review status in `/admin/studio`.

### Consequences

- No new npm dependencies, database schema migrations, or paid third-party subscriptions are required.
- All Square, Google Calendar, and GBP integrations fail closed and degrade gracefully when optional environment variables are not yet configured (setup documented in `docs/studio-integrations-and-hydrogen-setup.md`).
- Public `/start-order` validation, GA4 lead tracking, and `CAL-9` hold remain intact.

## 2026-10-21 - Authorized Postrelease Search Console And GA4 Operations

### Status

Accepted by explicit owner instruction. Sitemap and retention API operations
are verified complete; all five new browser indexing requests failed at submission
because Google's page could not connect to the reCAPTCHA service.

### Context

After the verified Batch 1/2 release, the owner requested sitemap submission,
14-month GA4 event retention, and Request Indexing for the gallery, homepage,
custom cakes, wedding cakes, and sugar cookies pages. Existing GSC reporting
uses a read-only scope; the configured domain property grants `siteFullUser`.
GA4 property `504065366` initially retained event data for two months.

### Options Considered

- Perform all actions through the browser or broaden the reporting toolkit's
  permanent scopes.
- Use existing credentials with one-off write-scoped API calls, preserve normal
  reporting permissions, and use the signed-in browser for Request Indexing.

### Decision

Use the API-first approach authorized for this task. Submit
`https://thesweetfork.com/sitemap.xml` for `sc-domain:thesweetfork.com` with a
one-off `webmasters` scope. Update only GA4 `event_data_retention` to
`FOURTEEN_MONTHS`; preserve activity-reset behavior and unrelated settings.
Keep credentials external and their contents uninspected/unprinted. Use the
existing visible Chrome session for the five UI-only indexing requests, recording
each confirmation individually. Keep application code and toolkit defaults
unchanged, and leave documentation updates unstaged.

### Consequences

- Sitemap submission returned HTTP 204. Readback shows submission at
  `2026-10-21T13:37:22.543Z`, pending processing, zero errors/warnings, and
  15 submitted URLs.
- GA4 readback confirms `FOURTEEN_MONTHS` event retention, with
  `resetUserDataOnNewActivity=true` and existing `FOURTEEN_MONTHS` user retention
  preserved. No 403 or browser fallback was required for either API operation.
- All five URL Inspection requests were attempted in order in the existing
  authenticated Chrome profile; the gallery also received one reload/retry.
  Each failed at submission with no confirmation and a reCAPTCHA service
  connection message. No login, 2FA, or interactive challenge appeared. GSC
  reports the gallery as discovered but not indexed; the other four URLs are
  already indexed. These existing statuses do not confirm a new crawl request.
- Leave the final browser error open for the owner, then retry the five
  already-authorized requests once Google's connection issue is resolved or
  later. No repeat sitemap/retention write is needed. Submission does not
  guarantee indexing or restore previously expired analytics data.
- This is one-time owner authorization; unrelated future external writes and
  Git publication still require authorization. Existing `output/` and `tmp/`
  remain untouched, and no production inquiry was submitted.

## 2026-10-21 - Scope Production Type Checking To Application Sources

### Status

Accepted release-gate repair.

### Context

After the authorized fast-forward, tests, lint, and `npm run typecheck` passed
in primary, but `npm run build` picked up an existing ignored Cloudflare project
at `scratch/pricing-calibration-site/db/index.ts` through the base config's
repository-wide TypeScript glob. The clean task worktree had built successfully
because that unrelated local project was absent.

### Options Considered

- Move/delete the user's scratch project or bypass build type checking.
- Use explicit application/configuration includes, retaining generated Next types.

### Decision

Align `tsconfig.json` source discovery with `tsconfig.typecheck.json`: include
`src/**/*.ts`, `src/**/*.tsx`, root middleware/framework/Tailwind configs,
`next-env.d.ts`, and `.next/types/**/*.ts`. Preserve strict compiler settings and
all tracked application TypeScript entrypoints. Do not change ignored artifacts
or disable type validation. Commit this small configuration repair on the task
branch, fast-forward primary, and repeat the failed production build there.

### Consequences

Production builds and the explicit typecheck cover the same application source
scope, with generated route checks additionally retained for the build. Unrelated
local report/prototype TypeScript no longer changes production build behavior.

## 2026-10-21 - Authorized Batch 1 And Batch 2 Production Release

### Status

Accepted by explicit owner instruction in the release turn.

### Context

Batch 1 is `fa2fd5b`; Batch 2 is `d3b45f0`. The owner authorized a clean
checkpoint, preservation of the dirty primary documentation, fast-forward of
primary `main`, removal of the temporary worktree, push to `origin/main`, and
read-only production verification. Primary `main` was at `8b79ceb`; fresh
`origin/main` is `b3fd3e0` and is an ancestor of the release branch.

### Options Considered

- Discard or stash the primary notes and risk losing operational context.
- Preserve the unique notes verbatim in committed documentation and retain a
  full temporary backup outside the checkout before restoring tracked files.

### Decision

Preserve the monitoring-account and weekly-owner-briefing notes verbatim in this
log and HANDOFF. Keep existing `output/` and `tmp/` contents unchanged, verified
by path/size/mtime inventory. Back up the original documents in
`/tmp/sweet-fork-release-preservation.json`. Fast-forward only; do not force-push,
rebase, or rewrite existing commits. The owner's specific release instruction
authorizes this push to `main` despite the default branch workflow. Use Git CD
and the existing Netlify project, then verify the published commit and live HTTP
responses. Preserve the approved sitemap policy: omit `lastModified` where no
reliable content date is tracked instead of manufacturing deployment dates.

### Consequences

- Primary tracked files will be clean; original untracked report artifacts remain.
- The temporary worktree can be archived after primary revision and quality checks.
- Catalog metadata stays code-owned for all six product routes. No production
  database update is needed merely to make the public snippets match defaults.
- Release verification is read-only and does not create inquiries or change GA4.

## 2026-09-19 - Dedicated Grok Bot Admin Monitoring Account

### Status

Accepted

### Context

External monitoring bots (Grok Bot) require authenticated access to observe and monitor The Sweet Fork admin system (including dashboard health, inquiries, orders, and calendar status). Reusing personal owner accounts or granting owner-level permissions would violate least-privilege principles and create unnecessary operational risk (such as order deletion or access-control changes).

### Options Considered

- Reuse an existing owner account (Brandon Beltran, Melissa Beltran, or Dev Admin).
- Grant the bot an owner role in `user_roles`.
- Provision a dedicated least-privilege Supabase Auth account with email `grok-bot@thesweetfork.com`, an active `profiles` record, and a `manager` role in `user_roles`, storing credentials only in the git-ignored `.env.local`.

### Decision

Provision a dedicated Supabase Auth user with email `grok-bot@thesweetfork.com`, full name `Grok Bot Monitor`, an active `profiles` record, and a `manager` role in `user_roles`. Store the email and generated secure password only in `.env.local` as `GROK_BOT_EMAIL` and `GROK_BOT_PASSWORD`. Do not print, commit, or push the password.

### Consequences

- Grok Bot can authenticate to `/admin/login` or via the Supabase Auth API to monitor administrative operations without session conflicts.
- The account has least-privilege `manager` access: it cannot alter admin roles or permanently delete cancelled orders.
- Credentials remain confined to the ignored `.env.local` file.


## 2026-10-21 - Batch 2 Local SEO, Inquiry Context, And Allergen Policy

### Status

Accepted for local implementation. Batch 1 checkpoint commit authorized;
Batch 2 remains unstaged. No push or deployment authorized.

### Context

The owner approved the remaining audit recommendations after Batch 1. The
production baseline b3fd3e0 already includes custom/wedding/cookie metadata
updates, so Batch 2 refines the requested eight routes without reverting those
fixes. Managed FAQ and pricing data can override fallback copy.

### Options Considered

- Edit fallback metadata only, leaving managed names and layout suffixes ambiguous.
- Put gallery titles and user-editable inspiration notes in URL parameters.
- Keep public SEO identity and allergen policy code-owned; resolve public gallery
  IDs to verified context and reuse the pricing guide's current data.

### Decision

Checkpoint Batch 1 locally as `fa2fd5b` on `codex/analytics-batch-one`.
Use a fixed `https://thesweetfork.com` canonical origin and one shared Bakery ID,
with explicit route titles, one brand suffix, lowercase `hasMenu`, structured
service areas, approved imagery, and a priceRange derived from public pricing.
Preserve local home-address privacy and existing FAQ schema without adding new
schema types or FAQ rich-result work. The Schema.org [hasMenu definition](https://schema.org/hasMenu)
and [Bakery vocabulary](https://schema.org/Bakery) were checked for supported fields.
Add local cake/cookie copy and discreet pricing/lead-time guidance while retaining
managed content and active-product visibility elsewhere.
Standardize inquiry CTA events with bounded source locations and product categories;
preserve existing product/wedding events for continuity. Gallery references stay
in session-only storage as public IDs, resolved against public gallery content;
visitors explicitly apply inspiration so saved answers are not overwritten.
Improve palette/URL guidance without weakening shared server validation.
Public ingredient/dietary FAQ answers use the shared-kitchen policy even if older
managed copy conflicts. Macarons may be described as almond-flour-based, never
marketed as gluten-free. Products are not suitable for celiac disease or severe
allergies. No customer data, gallery IDs, or inspiration URLs enter analytics.

### Consequences

- Original primary-checkout work remains untouched; all new code stays in the
  same isolated worktree after the local Batch 1 checkpoint.
- No database content, schema, auth, account settings, or dependencies change.
- Prices and schema share the public pricing source; gallery context requires
  the same browser session and fails safely when storage is unavailable.
- Helpful FAQ text remains visible; no search feature or ranking is promised.
- Production delivery/GA4 collection verification follows an approved deployment.

## 2026-10-21 - Batch 1 Analytics Reliability And Technical SEO

### Status

Accepted for local implementation; no publication or external configuration change authorized.

### Context

The owner approved the audit's event queue, reporting, technical SEO, gallery,
and pricing measurement fixes. The primary checkout at `8b79ceb` is two commits
behind the verified Netlify production and remote `main` revision `b3fd3e0`.
Those intervening commits explain the metadata mismatch and already introduce
independent Search Console totals plus verified/unverified lead reporting.
The primary checkout contains unrelated documentation edits and report assets.

### Options Considered

- Implement against the stale checkout, risking regression of deployed fixes.
- Update the dirty primary checkout in place.
- Use a clean task worktree based on verified production, preserving the primary checkout.

### Decision

Use `codex/analytics-batch-one` in the attached `analytics-batch-one` worktree,
starting at `b3fd3e0`; no integration branch currently exists. Keep deployed
metadata, the apex canonical, lead verification, and social normalization.
Queue only sanitized, eligible production custom events in bounded memory;
one-time milestones are consumed only after dispatch or queue acceptance.
Keep the existing initial-pageview / Enhanced Measurement ownership split.
Reports use production-host filters and completed property-timezone days;
Search Console headlines explicitly use ungrouped final Web property totals.
Inquiry step reports describe aggregate events, not ordered abandonment.
Omit sitemap modification dates until reliable content timestamps exist,
noindex the forms blueprint, limit image preloads, and reject camera filenames
as descriptive image fallbacks. Gallery navigation measures destinations and
manual homepage interactions only; pricing exposure observes its real section.

### Consequences

- Original `DECISIONS.md`, `HANDOFF.md`, `output/`, and `tmp/` remain untouched.
- No GA4 settings, inquiry records, database schema, dependencies, or deployment change.
- Existing historical data cannot be repaired by queueing future events.
- Changes remain unstaged for review; production submission QA remains owner-controlled.

## 2026-08-15 - Remove The Page-View Lead Rule And Require Verified Inquiry Semantics

### Status

Accepted and applied

### Context

The monthly SEO review exposed far more `generate_lead` events than persisted
inquiries. A live Admin API audit found one event-create rule,
`properties/504065366/dataStreams/12126159657/eventCreateRules/15350934572`,
that creates `generate_lead` from `page_view` when `page_location` contains
`Thesweetfork.com`. For August 1–14, this produced 179 unlabeled events while
four events carried the deployed `inquiry_wizard_v3` contract. The same live
period showed four validation events, all with step, field, error-code, form
version, and device labels, so the prior missing diagnostic-label concern is
not current.

Search reporting also derived totals from capped query tables, product snippet
copy could be overridden by database content, and Facebook/Instagram referrals
were fragmented across raw domains.

### Options Considered

- Keep the event-create rule and compensate manually in every report.
- Rewrite or delete historical Analytics events.
- Guardedly delete only the exact event-create rule, preserve history, and
  make reporting semantics explicit in code.

### Decision

Use a dry-run-by-default Admin API command that deletes only the exact audited
rule after verifying its full condition shape, property, data stream, key
events, and custom dimensions. Require `form_version=inquiry_wizard_v3` before
labeling a `generate_lead` event as a verified inquiry lead; report all other
instances separately as unverified events. Do not delete historical event data.

Compute Search Console summaries from ungrouped total rows, independently of
capped query/page tables. Keep the five priority route snippets code-owned.
Generate Facebook and Instagram campaign links with `utm_medium=social`, a
`YYYY-MM-lowercase-kebab` campaign name, and `bio|post|story|reel` content;
normalize known referral domains while retaining the raw acquisition table.

### Consequences

- Historical contaminated events remain visible but are not called customer
  leads in the monthly report.
- July 30 onward cannot support a clean conversion comparison until the rule is
  removed; the first full post-removal period is the new measured baseline.
- The general GA4 audit now flags any `page_view` to `generate_lead` create
  rule so the configuration cannot remain invisible to future reviews.
- Applying the deletion remains a production mutation and requires explicit
  action-time owner approval after reviewing the dry run. The owner approved
  it on August 15, 2026 after confirming that persisted inquiry submissions
  would remain captured. The guarded command deleted the one fixed rule, a
  fresh audit returned zero event-create/edit rules and retained
  `generate_lead` as an `ONCE_PER_EVENT` key event, and the follow-up dry run
  proposed zero changes.

## 2026-07-30 - Retire The Legacy Inquiry Key Event After Production QA

### Status

Accepted

### Context

Owner-controlled production QA confirmed that one inquiry persisted, exactly
one authenticated admin record appeared, and exactly one `generate_lead`
appeared in GA4 DebugView and Realtime. The observed analytics contained no PII,
customer free text, identifier, exact date, URL or URL component, filename, or
link count. Mobile navigation and draft restoration also passed. The temporary
`inquiry_submitted` key event was therefore no longer needed as a parallel
conversion.

### Options Considered

- Retain both key events indefinitely and accept duplicate lead semantics.
- Delete or rewrite historical `inquiry_submitted` event data.
- Delete only the uniquely audited legacy key-event configuration while
  preserving historical data and every protected key event.

### Decision

Use a dedicated, dry-run-by-default Admin API command to delete only
`properties/504065366/keyEvents/15190855388`, after proving it is the sole
custom, deletable `inquiry_submitted` resource on the unambiguous Sweet Fork
property. Preserve `purchase`, `generate_lead`, `qualify_lead`, and
`close_convert_lead`, their counting/default-value settings, the property
configuration, and all custom definitions. Keep the general desired-state
configuration command non-destructive.

### Consequences

- The final key-event list has one inquiry conversion:
  `generate_lead`, counted `ONCE_PER_EVENT`.
- Historical `inquiry_submitted` Analytics events remain available; only their
  key-event configuration was removed.
- The cleanup command is idempotent and blocks if property identity, duplicate
  resources, protected key events, or requested custom dimensions are
  ambiguous.
- The service account should now be downgraded from GA4 Editor to Viewer unless
  another explicitly approved property mutation is planned.

## 2026-07-30 - Mark Persisted Leads As Key Events And Report In Mountain Time

### Status

Accepted

### Context

The local Admin API audit unambiguously identified The Sweet Fork property as
`properties/504065366`, with USD currency and food-and-drink industry category.
Although the application emits `generate_lead` only after confirmed inquiry
persistence, the property did not contain that key event. Its reporting
timezone was `America/Los_Angeles`, one hour behind the bakery's Centerville,
Utah operations and the application's `America/Denver` business-time source of
truth. The legacy `inquiry_submitted` key event still exists and has not yet
been compared with `generate_lead` in controlled production QA.

### Options Considered

- Leave the property unchanged and compensate in reports.
- Create `generate_lead`, immediately delete `inquiry_submitted`, and leave the
  timezone unchanged.
- Idempotently create only the missing `generate_lead` key event, change only
  the reporting timezone to Mountain Time, and temporarily retain every
  existing key event through production QA.

### Decision

Use the Admin API desired-state command to create `generate_lead` only when
absent, with `ONCE_PER_EVENT` counting and no default monetary value. Set the
property timezone to `America/Denver` using an update mask containing only
`time_zone`. Preserve the property name, account, industry category, USD
currency, service level, property type, and all other property settings.

Preserve `purchase`, `qualify_lead`, `close_convert_lead`, and
`inquiry_submitted`. Preserve all custom definitions, including the existing
`step_name` display-name capitalization. `inquiry_submitted` remains temporary
until an owner-controlled production inquiry proves that persistence, admin
readback, DebugView, Realtime, exact-once behavior, and privacy protections all
work together.

### Consequences

- New lead events are reportable as the intended primary GA4 key event.
- GA4 daily reporting boundaries now align with the bakery's Mountain Time
  operations and daylight-saving rules.
- Google documents timezone changes as forward-only; the shift can create a
  temporary flat spot or spike and reports may briefly use the prior timezone
  while processing completes.
- After successful production QA and explicit approval, retire only the freshly
  audited `inquiry_submitted` key-event resource through
  `properties.keyEvents.delete`, then re-audit. The toolkit deliberately does
  not automate deletion in its desired-state command.
- Historical Analytics data and the application event implementation are not
  deleted or rewritten.

## 2026-07-30 - Keep Analytics Operations Local, Credential-Opaque, And Read-Only By Default

### Status

Accepted

### Context

The owner needs repeatable GA4 and Search Console audits, custom-dimension
configuration, inquiry reporting, and production QA support. A dedicated
service account and external local environment already exist. The credential
must never enter the repository or a hosted runtime, and the work does not
justify Google Cloud compute, billing, or a second operations platform.

### Options Considered

- Run ad hoc commands with manually copied credentials.
- Deploy scheduled reporting or configuration code to a hosted Google Cloud
  service.
- Add a local toolkit that uses Google-supported Node.js clients and Application
  Default Credentials, validates identifiers, defaults to reads, and gates the
  narrow custom-dimension write behind an explicit flag.

### Decision

Keep analytics operations in local `.mjs` scripts using
`@google-analytics/admin`, `@google-analytics/data`, and `googleapis`.
Authentication is delegated to Google's client libraries through the
externally configured credential path. Repository code may verify file
readability but may not read, print, copy, fixture, or commit credential
contents.

All operations are read-only by default. The only write command is the
idempotent approved desired-state configuration, and it requires an explicit
`--apply`. It creates only absent approved Event-scope parameters and the
approved `generate_lead` key event, updates only the approved timezone field,
reports display-name differences without renaming, and blocks
duplicate/scope/archive/configuration conflicts. Reports remain aggregate and
exclude inquiry records, customer-entered content, inspiration URLs, and
authentication material.

### Consequences

- Operations require an approved local shell with the external environment
  loaded; no analytics credential is exposed to the web app or CI.
- No BigQuery, Cloud Run, Cloud Functions, Compute Engine, Cloud SQL, Vertex AI,
  Gemini API, billing account, or paid hosted service is introduced.
- JSON output supports future local automation without changing the security
  boundary.
- The owner must perform the controlled browser inquiry and DebugView check;
  the toolkit will only read Realtime results.

## 2026-07-30 - Treat Only Persisted Inquiries As GA4 Leads

### Status

Accepted

### Context

The public inquiry wizard had privacy-safe funnel events and emitted `inquiry_submitted` after an HTTP success response, but it did not use GA4's recommended `generate_lead` event. Inquiry diagnostics also lacked stable step/field/error identifiers and a form version, blur validation could inflate error counts, and successful step recompletion after backward navigation could inflate completion counts.

### Options Considered

- Keep `inquiry_submitted` as the primary conversion and configure it as a GA4 key event.
- Treat the final wizard step or `inquiry_step_completed` as the primary conversion.
- Emit `generate_lead` only after the server explicitly confirms required Supabase persistence, with session-level duplicate prevention and a versioned privacy-safe event contract.

### Decision

Use `generate_lead` as the sole primary inquiry conversion event. The API response includes `persisted: true` only after the inquiry, line items, optional references, and required internal notification record have been saved. The client may emit `generate_lead` only from that confirmed response path and only once per mounted inquiry session; failed requests and failed persistence cannot consume the one-time lead guard, so a later successful retry emits once.

Keep `inquiry_started`, `inquiry_step_viewed`, `inquiry_step_completed`, `inquiry_validation_error`, and `inquiry_back_clicked` as diagnostics under the centrally versioned inquiry contract. The URL-only inspiration decision advances that contract to `inquiry_wizard_v3`. Step completion records the first successful completion per inquiry session and is not a key event. Validation errors are emitted only on advance/submit attempts with stable step, field, and error codes. Customer names, contact details, exact event dates, database/reference IDs, URLs, filenames, and customer-entered free text remain excluded by the analytics parameter allowlist and bounded inquiry parameter values.

### Consequences

- GA4 lead totals align with successfully persisted inquiry records instead of wizard progress.
- React rerenders and repeated calls cannot duplicate the lead event; failed-then-successful retries still produce one lead.
- Existing historical `inquiry_submitted` and `inquiry_step_back` data remains in GA4, but new reporting uses `generate_lead` and `inquiry_back_clicked`.
- The owner must mark `generate_lead` as a GA4 key event, register any desired custom dimensions, link Search Console, and build the funnel exploration manually.
- No Supabase schema or migration change is required.

## 2026-07-30 - Keep Customer Inspiration References URL-Only

### Status

Accepted

### Context

The current public wizard no longer exposes a file control, but its request still used multipart `FormData`, active inquiry settings retained upload-bucket remnants, the link field required customers to enter an explicit protocol, and GA4 named its safe presence Boolean `has_inspiration_images`. The owner confirmed that customer file uploads are not wanted at this time.

### Options Considered

- Restore or retain a configurable customer-upload path using Supabase Storage.
- Remove all inspiration references from the inquiry.
- Keep optional publicly accessible links, normalize safe protocol-less domains, store the URLs with the inquiry, and exclude every URL detail from analytics.

### Decision

Customer inspiration references are URL-only. The wizard provides one optional newline-separated field for up to six publicly accessible links. It trims each line, ignores blanks, preserves valid explicit HTTP/HTTPS URLs, and normalizes practical bare public domains to HTTPS. Invalid lines receive one clear inline field error without deleting the other entries.

The public inquiry request uses JSON, not multipart form data. The application does not fetch, crawl, preview, download, or upload customer reference content. Existing `inquiry_assets` `reference-link` rows remain the persistence model and authenticated inquiry detail remains the owner view; no new attachment table, Storage policy, bucket, or migration is introduced. Historical upload-shaped records and the separate authenticated marketing-media workflow are not deleted by this decision.

GA4 may receive only the bounded Boolean `has_inspiration_links`. URLs, domains, paths, query strings, link counts, filenames, and customer-entered reference text remain prohibited. The central form version advances to `inquiry_wizard_v3`.

### Consequences

- The inquiry flow has one clear reference mechanism without file security, retention, or deletion ambiguity.
- Protocol-less Pinterest, Instagram, Google Drive, Dropbox, bakery-site, and similar public domains can be submitted without asking customers to type `https://`.
- Existing links continue to persist through wizard navigation/draft restoration, store with the inquiry, and render for Melissa in authenticated admin.
- A future customer-upload feature requires a separately approved storage, authorization, validation, security, retention, deletion, and privacy design.
- No Supabase schema, Storage, or hosted-data change is required.

## 2026-07-12 - Use Versioned Admin Quotes For Post-Inquiry Pricing

### Status

Accepted

### Context

The existing inquiry estimate is useful for early triage, but it is intentionally broad and cannot efficiently turn the additional details learned in a client conversation into a defensible customer quote. The bakery needs a fast private workflow that values the owner's time, direct costs, delivery, overhead, and profit without exposing internal assumptions to customers or drifting away from the public starting prices.

### Options Considered

- Keep the current inquiry estimate and finish every quote manually in notes or email.
- Use a standalone spreadsheet as the primary calculator and copy results into the admin.
- Add a mutable total directly to the inquiry record.
- Add a private, versioned admin quote builder backed by an owner-controlled pricing profile, immutable finalized snapshots, and an authoritative handoff into order conversion.

### Decision

Use a versioned admin quote builder as the source of truth for post-inquiry pricing. The engine calculates stage-based owner labor, materials, packaging, special costs, fixed and variable overhead, round-trip delivery expense and setup labor, contingency, rush charges, discounts, tax, deposit, and margin. Public starting prices remain warning floors sourced from the current website intent: custom cakes `$80`, wedding cakes `$300`, cupcakes `$36` per dozen, sugar cookies `$48` per dozen, macarons `$30` per dozen, and DIY kits `$25`.

Store the editable pricing profile in the private `site_settings` key `quote.pricing-profile`. Only owners may save it. The initial profile is a calibration seed, not an approved promise; the admin explicitly warns that the owner must review it. The delivery seed uses the 2026 IRS business-mile benchmark of `$0.725` per mile, while labor, time, material, overhead, margin, delivery minimum, tax, deposit, and product presets remain editable.

Persist quote revisions in `inquiry_quotes`. Drafts may be recalculated and edited. Finalization revalidates and locks the saved snapshot instead of silently applying a newer profile. Finalized content is database-protected from mutation; creating a revision atomically retires the current finalized version and creates a new current draft. Customer scope and message text are regenerated on the server from safe quote data and never trusted from browser fields.

When an inquiry has a current finalized quote, order conversion reloads that snapshot on the server and treats its total, deposit, tax, summary, and cent-allocated line pricing as authoritative. Hidden or read-only browser values cannot override it. A database trigger verifies the quote ID and version are still current and finalized for that inquiry at the exact order-insert boundary. Inquiries without a finalized quote retain the existing manual conversion path, with the deposit constrained to the order total. Finalizing a quote does not send email, create an invoice, collect payment, or create an order.

### Consequences

- The owner can quote from one admin workflow while retaining a complete revision history and customer-safe copy.
- Internal cost, labor, margin, and warning details remain private.
- Website starting prices act as visible calibration warnings rather than guaranteed fixed prices.
- The new migration must be reviewed and applied before the quote route can operate against a deployed database.
- A spreadsheet can still be used later as a secondary calibration/export tool, but it is not the authoritative pricing store.

## 2026-07-04 - Permanent Order Deletion Is Owner-Only And Cancelled-Only

### Status

Accepted

### Context

Admin order deletion was implemented as a permanent hard delete after verifying existing FK behavior: order-owned rows cascade, optional calendar/notification references set null, and customers/inquiries are preserved. The first implementation allowed both `owner` and `manager` roles to permanently delete an order and did not restrict deletion by order lifecycle status. That was too broad for legitimate business and payment records, especially completed, fulfilled, active, upcoming, awaiting-payment, or unknown-status orders.

### Options Considered

- Keep owner/manager deletion for every order status.
- Hide the delete button for non-cancelled orders while keeping the server action broad.
- Add a new archive/soft-delete model.
- Restrict permanent deletion to owner users and currently cancelled orders, enforced by both UI eligibility and the server mutation.

### Decision

Permanent order deletion is owner-only. Managers may continue normal order-management workflows but cannot permanently delete orders. Only orders whose current database status is `cancelled` may be permanently deleted. The server action re-authenticates the admin, requires the owner role, validates the PostgreSQL lexical UUID, requires exact typed confirmation, reloads the current order row, confirms the current database status is still `cancelled`, and only then deletes the fixed `orders` row. Completed, fulfilled, active, upcoming, awaiting-payment, draft/quoted/confirmed/in-production, and unknown-status orders are retained.

The typed confirmation for an eligible deletion is exactly `DELETE`. The confirmation dialog identifies the record by order reference, full UUID, and a safe non-PII order label. Browser-facing failures remain generic while server diagnostics stay limited to safe reason, operation, order UUID, SQLSTATE, constraint, and table fields when available.

### Consequences

- Accidental permanent loss of legitimate business and payment records is less likely.
- A status race from cancelled to any other status fails safely because the mutation uses the freshly loaded database status.
- The hard-delete data model remains unchanged; no migration, archive system, or RLS change is required.
- Customers and inquiries remain preserved when an eligible cancelled order is deleted.

## 2026-07-04 - Legacy Order Deletion Accepts PostgreSQL UUID Syntax

### Status

Accepted

### Context

After admin hard deletion was added, new disposable QA orders could be deleted, but two old cancelled test-shaped orders with IDs `00000000-0000-0000-0000-000000000002` and `00000000-0000-0000-0000-000000000005` returned the generic admin error. A guarded rollback delete against production PostgreSQL succeeded for both rows, and the FK catalog showed only intentional order-owned cascades (`order_items`, `payments`, `order_notes`) plus optional `SET NULL` references (`calendar_entries`, `notification_logs`). The application helper rejected those IDs before querying Supabase because its UUID validator required RFC version/variant bits, while PostgreSQL's `uuid` type accepts the all-zero lexical form.

### Options Considered

- Leave the stricter RFC validator and manually clean up the old rows.
- Special-case only the two known all-zero IDs.
- Replace the helper validator with PostgreSQL UUID lexical validation and keep malformed values blocked before database access.
- Add a migration or FK delete-action change.

### Decision

Use PostgreSQL UUID lexical validation in the order deletion helper: `8-4-4-4-12` hex groups without enforcing RFC version or variant nibbles. Keep malformed strings rejected before any database query. Preserve the existing hard-delete model and FK behavior; no schema, RLS, trigger, or cascade migration is required. Add safe server diagnostics for Supabase/PostgreSQL load/delete failures, limited to operation, SQLSTATE code, constraint name, and table name when available.

### Consequences

- Legacy all-zero UUID orders can be deleted through the same admin-only server action as normal generated orders.
- Newly generated UUIDv4 orders continue to delete normally.
- Browser-facing errors remain generic, while server logs can distinguish validation, load, and delete failures without PII.
- No arbitrary table/ID deletion path was introduced, and no service-role key is exposed to browser code.

## 2026-07-04 - Admin Orders Use Recoverable Queues And Hard Delete Orders

### Status

Accepted

### Context

Production `/admin/orders` reported three total orders while every visible queue tab showed zero. Read-only production inspection found all three counted records were valid `orders` rows with `status = 'cancelled'`. The Orders page counted all fetched rows, but its queue taxonomy exposed only Active, Awaiting payment, Upcoming, and Completed. Cancelled rows were treated as finished, excluded from Active/Awaiting/Upcoming, and not included in Completed. The schema has no order soft-delete or archived flag; order child rows (`order_items`, `payments`, `order_notes`) intentionally cascade on order deletion, while `calendar_entries` and `notification_logs` set `order_id` to null. Customers and inquiries are preserved.

### Options Considered

- Add cancelled orders to Completed.
- Keep Active as the default and add only a Cancelled queue.
- Add an All queue plus a Cancelled queue, and make All the default recovery view.
- Add a new soft-delete/archive schema field before exposing deletion.
- Hard-delete orders through the existing admin/RLS model, relying on verified foreign-key behavior.

### Decision

Add an `All` queue as the default Orders view and add a first-class `Cancelled` queue. Queue counts and visible rows now derive from shared queue membership helpers, and unknown future/legacy statuses remain reachable through All with an explicit unmapped-status label. Order search is applied after the base order fetch so optional customer joins do not hide records that match only order/event/reference fields.

Implement admin-only hard deletion through a server action guarded by the existing authenticated admin roles (`owner` or `manager`) and a fixed-table deletion helper. Deleting an order removes the order row and lets verified FK cascades delete order items, payments, and order notes. Customer and inquiry rows are preserved; calendar and notification references are unlinked by FK behavior.

### Consequences

- Cancelled orders can no longer be silently inaccessible.
- The three production rows remain untouched and are reachable in All and Cancelled.
- Deletion is destructive and accurately labelled as permanent.
- The delete action is intentionally server-side; no service-role key is exposed to browser code.
- If the business later needs accounting-grade audit retention for deleted orders/payments, replace hard delete with an explicit soft-delete/archive model and migration.

## 2026-07-03 - Quick Add Custom Order Items Use Nullable Product References

### Status

Accepted

### Context

The admin Orders quick-add flow is for backfilling existing orders with a minimal item description. The first implementation attached every quick-add item to the first active product as a workaround, which made custom backfill rows look related to a specific catalog product even when they were not. The existing `order_items` schema already allows `product_id` to be nullable while preserving required display and category fields (`product_label`, `product_type`).

### Options Considered

- Keep attaching quick-add items to the first active product.
- Add a dedicated system-level `Custom item` product row.
- Add a schema migration or enum change for a new custom item type.
- Use the existing nullable `order_items.product_id` path for quick-add custom rows.

### Decision

Use `order_items.product_id = null` for Quick add custom items. Keep the entered item description as `order_items.product_label`, and keep the existing required `product_type` field as a category fallback for capacity/reporting compatibility. Full manual orders and inquiry conversions continue to use real product references when available.

### Consequences

- No migration is required.
- Existing quick-add orders still display from `product_label`.
- New quick-add rows no longer imply a catalog-product relationship.
- If the owner later wants category selection in Quick add, the form can expose `product_type` without changing storage shape.

## 2026-07-03 - Admin Business Timezone Source Of Truth

### Status

Accepted

### Context

At approximately 11:03 PM Mountain Time on Friday, July 3, 2026, the admin dashboard displayed Saturday, July 4, 2026. The admin code had multiple business-day calculations that derived `YYYY-MM-DD` keys from UTC via `toISOString().slice(0, 10)` or `getUTC*`, which rolls the bakery day forward before midnight in Utah.

### Options Considered

- Keep UTC-derived date keys and adjust the dashboard heading only.
- Use a fixed UTC-7 offset for Mountain Time.
- Add a date library for timezone handling.
- Use the platform `Intl.DateTimeFormat` API with the IANA timezone `America/Denver`.

### Decision

Use a shared `BUSINESS_TIME_ZONE = "America/Denver"` utility for bakery business-date keys, business-month keys, date-key arithmetic, business-date formatting, and UTC timestamp ranges for a Mountain business day. Keep database timestamps stored as UTC ISO strings, and convert them to `America/Denver` only for display and business-day boundaries.

### Consequences

- The admin dashboard, order queues/summaries, calendar defaults, calendar today highlighting, calendar note boundaries, short-lead calculations, and admin timestamp displays no longer depend on UTC rollover or the administrator's browser/device timezone.
- MST and MDT are handled by the runtime timezone database instead of a hardcoded offset.
- No new date dependency was added.
- Future admin code that needs "today" or current business date should import the shared business-time helper instead of using `new Date().toISOString().slice(0, 10)`.

## 2026-07-03 - Admin Dashboard Finance Visibility And Reports Scope

### Status

Accepted

### Context

The admin dashboard needed compact booked-ahead and pending-value visibility, plus a private owner preference to hide finance cards when the dashboard should focus on operations. The existing schema already stores order value as `orders.total_amount` and inquiry ranges as `inquiries.estimated_min` / `estimated_max`, so adding another order-value field would duplicate existing data.

### Options Considered

- Add a new confirmed-order value column and migrate existing orders.
- Reuse `orders.total_amount` for booked/revenue reporting and expose it in the new manual-order form.
- Derive pending inquiry value from the midpoint of stored estimate ranges.
- Derive pending inquiry value from the high end of stored estimate ranges.

### Decision

Reuse `orders.total_amount` as the source of truth for booked-ahead stats, manual order value, and lightweight reports. Store the dashboard visibility preference as the private `site_settings` key `dashboard.finance` with fallback `{ "showFinance": true }`. Calculate pending inquiry value from active inquiry estimate maximums, falling back to minimums when no maximum is stored. Reports exclude cancelled/draft/quoted orders and count confirmed, in-production, fulfilled, and completed orders by `event_date`.

### Consequences

- No schema migration is required for this dashboard pass.
- Manual orders now surface the existing `orders.total_amount` field directly at creation time.
- Pending value is intentionally optimistic pipeline value rather than a conservative midpoint.
- Trailing 12-month revenue is current month plus the previous eleven months; same month last year is shown separately for comparison.
- If the owner later needs accounting-grade revenue, reports should switch from booked order totals to paid payment records after payment reconciliation is complete.

## 2026-07-02 - GA4 Initial Page View With Enhanced History Measurement

### Status

Accepted

### Context

Post-cutover production verification showed the direct GA4 tag initialized on `https://thesweetfork.com`, but direct landing on the homepage did not send a GA4 `/g/collect` `page_view` request. Automatic page views were intentionally disabled with `send_page_view: false` to avoid duplicates, but the manual route-change tracker also used a `gtag('config', ..., { send_page_view: false })` call, which updates GA4 configuration without reliably emitting a page-view hit. Client-side navigation emitted one page view in production through GA4 Enhanced Measurement. A first code pass that emitted explicit page views for every App Router/history change fixed initial loads but duplicated navigation, back, and forward page views because the GA4 data stream also sends page views for browser history changes independently of `send_page_view: false`.

### Options Considered

- Re-enable automatic GA4 page views and keep manual App Router tracking.
- Keep `gtag('config')` route-change calls and remove `send_page_view: false`.
- Emit explicit `gtag('event', 'page_view')` events for every App Router/history change.
- Emit one explicit initial page view from code and let the GA4 data stream's Enhanced Measurement history listener own SPA navigation page views.

### Decision

Keep the single direct GA4 tag and bootstrap config with `send_page_view: false`, then emit one explicit initial `gtag('event', 'page_view')` from code after the tag is ready on eligible public production hosts. Do not emit explicit page views for later App Router/history changes while the production GA4 stream's Enhanced Measurement browser-history page-view setting remains enabled. Strip query strings and hashes from the code-owned initial page-view payload, preserve public-host/admin/localhost/preview gating, and keep custom event payload allowlists unchanged.

### Consequences

- Initial public production route loads get the missing page view without turning bootstrap automatic page views back on.
- App Router navigation, browser back, and browser forward stay single-counted in production because GA4 Enhanced Measurement remains the single source for history-change page views.
- Query values are not sent by the code-owned initial page view, reducing PII risk.
- Strict Mode rerenders and provider remounts are guarded by a ref plus the window-level last-page-view key.
- If the GA4 data-stream Enhanced Measurement setting for browser-history page changes is disabled in the GA4 UI later, SPA navigation page views will require either a GA4 setting change or a new code strategy. That owner-only GA4 setting was not changed by this task.

## 2026-07-02 - Direct GA4 And Apex Canonical Migration Readiness

### Status

Accepted

### Context

The owner confirmed an existing active GA4 web stream for The Sweet Fork with Measurement ID `G-3FG4VD58VP`, no known GTM container, and an existing Search Console Domain property for `thesweetfork.com`. The current public v1 site was verified to use a direct Google tag for the same Measurement ID and no GTM marker was found in fetched HTML. Search Console examples show search equity split across apex, `www`, HTTP, legacy category routes, and stale storefront/demo URLs.

### Options Considered

- Create a new GA4 property or web stream for v2.
- Create and install Google Tag Manager for v2.
- Reuse the existing GA4 stream with a direct, public-route-only GA4 implementation.
- Keep `https://www.thesweetfork.com` as canonical because older v2 code used it.
- Switch v2 canonical output to `https://thesweetfork.com` and redirect `www` to apex.

### Decision

Reuse the existing GA4 stream with direct GA4 integration through `NEXT_PUBLIC_GA_MEASUREMENT_ID`. Do not add GTM, Google Ads remarketing, Google Signals, advertising personalization, Meta Pixel, or a cookie banner in this implementation. Gate tracking so it is disabled without a Measurement ID, disabled outside production, disabled on localhost, disabled on Netlify/Vercel temporary hosts, and absent from admin routes. Use `https://thesweetfork.com` as the v2 canonical origin for metadata, sitemap, robots, Open Graph, and structured data. Add explicit 301 mappings for useful legacy paths and 410 responses for stale storefront/demo URLs.

### Consequences

- Historical GA4 reporting is preserved instead of starting over.
- Duplicate GA/GTM installations are avoided.
- V2 preview and Netlify-host QA traffic does not pollute production GA4 by default.
- The owner must configure `NEXT_PUBLIC_GA_MEASUREMENT_ID=G-3FG4VD58VP` in Netlify production and verify GA4 Realtime/DebugView after DNS cutover.
- Existing Search Console property can continue to be used, with sitemap submission deferred until production-domain cutover.

## 2026-07-02 - Pre-Cutover Security Hardening Scope

### Status

Accepted

### Context

The pre-DNS-cutover security review found no confirmed Critical issue, but `npm audit --omit=dev` identified production dependency advisories affecting the installed Next.js patch line and transitive `ws`. Admin routes were already protected by server-side role checks and `robots.txt`, but did not emit explicit noindex metadata. Netlify env metadata also showed `SECRETS_SCAN_OMIT_KEYS` suppressing scanning for `SUPABASE_SECRET_KEY`.

### Options Considered

- Defer all security changes and only document findings.
- Apply a broad framework/dependency upgrade.
- Apply only localized, patch-level remediation and document non-blocking configuration hardening.

### Decision

Update the Next.js and `eslint-config-next` package declarations to the current 15.5 patch line, refresh the audited dependency graph, and add explicit `noindex,nofollow` metadata to admin login/protected layouts. Do not change DNS, rotate credentials, remove Netlify env vars, or redesign CSP/Auth/Storage during this launch gate review.

### Consequences

- Production dependency audit is clean after remediation.
- Admin pages have an additional crawl-prevention signal beyond `robots.txt` and redirects.
- The Netlify secret-scan omission remains a documented owner-review item rather than an untested launch-day config change.

## 2026-06-13 - Derive Featured Placement Semantics From Media Assignments

### Status

Accepted

### Context

Product pages needed better image presentation and category-specific examples while preserving the existing Supabase `media_assets` and `media_assignments` architecture. Admin media also had many assets with legacy `metadata.isFeatured = true`, which made “Featured” ambiguous for a non-technical owner.

### Options Considered

- Add new Supabase schema fields or tables for product page examples and featured placement state.
- Reuse the existing loose `metadata.isFeatured` flag for product-page carousels and admin sorting.
- Add code-level placement conventions on top of existing `media_assignments` rows and derive prominent placement state from assignment keys.

### Decision

Do not make schema changes or mutate production media data. Add `product.gallery.<slug>` page-placement conventions for optional product-page examples. Treat `home.gallery`, `home.offering.<slug>`, and `product.hero.<slug>` as required/prominent website placements. Admin “used on site” and missing-placement warnings are derived from these assignment keys. The legacy `metadata.isFeatured` flag remains editable only as a fallback homepage/gallery highlight.

### Consequences

- Product-page examples can be explicitly ordered later through the existing admin media assignment UI.
- Gallery-only/category photos no longer read as “featured placement” just because they are good photos.
- Missing homepage/product hero/card assignments can be warned about without blocking admin usage.
- Existing fallback behavior remains intact when assignments are absent or Supabase is unavailable.

## 2026-06-12 - Dedicated Codex Admin QA Account

### Status

Accepted

### Context

Final Netlify production-readiness validation requires authenticated admin checks for `/admin/login`, `/admin/inquiries`, and known deployed inquiry detail pages. The workspace did not have a reusable authenticated admin session or documented local QA credentials, which blocked repeatable admin browser validation.

### Options Considered

- Reuse a bakery owner/admin account.
- Ask the user for credentials each time admin validation is needed.
- Create a dedicated least-privilege Supabase Auth user for Codex QA checks and retain the credentials only in the ignored local environment file.

### Decision

Create a dedicated Supabase Auth user for Codex admin QA checks, with an active `profiles` row and a `manager` `user_roles` row. Store the email and generated password only in local `.env.local` as `CODEX_ADMIN_EMAIL` and `CODEX_ADMIN_PASSWORD`; do not print, commit, or push the password.

### Consequences

- Future local and deployed admin smoke checks can authenticate without using a real owner account.
- The account has manager-level admin access, not owner-level access.
- `.env.local` remains ignored and must not be staged or shared.

## 2026-06-12 - Restore Public Gallery Categories Without Schema Changes

### Status

Accepted

### Context

After the Netlify migration reached `main`, `/gallery` still loaded all 71 approved Supabase media assets but rendered only the `All` filter. Read-only Supabase inspection showed the public client could read 71 `page` media assignments but 0 `gallery-category` assignments because the current public RLS policy only exposes `media_assignments` rows with `page_key is not null`. The category assignment rows use `target_id` and no `page_key`.

The homepage also showed static generated fallback imagery because the featured/homepage media selection depends on category-assigned approved gallery media when no explicit homepage media placements exist.

### Options Considered

- Change Supabase RLS or schema to expose target-only gallery category assignments publicly.
- Run media import or assignment scripts.
- Keep reads server-side and use the existing privileged Supabase server client for category mapping when available.

### Decision

Use the public client for public media/page reads, but use the server admin client for gallery category-assignment and category-name mapping when a privileged server key is configured. Preserve fallback behavior for environments without Supabase media. For homepage offering images, prefer explicit homepage media placements, then approved category-matched gallery media, and only then static fallbacks.

### Consequences

- Restores gallery filters without schema changes, storage changes, import scripts, or production data mutation.
- Keeps public RLS unchanged while still rendering category labels server-side.
- Homepage can use approved Sweet Fork media from the Supabase marketing bucket even when no homepage-specific page placements have been assigned.

## 2026-06-12 - Cap Extreme Pricing Maxima for Operational Inquiry Estimates

### Status

Accepted

### Context

Known Netlify test inquiries `SF-D2B52E0E` and `SF-401FE62F` stored estimates of `$80 to $5,072` for simple 24-serving custom cake inquiries with a customer budget of `$150 to $300`. Read-only pricing inspection showed the live active Custom Cakes base price row has `maximum_amount = 5000`, which was being treated as an automatic estimate maximum instead of an upper review ceiling.

### Options Considered

- Mutate the live `product_prices` row back to a smaller maximum.
- Ignore the broad stored estimates and ask admins to read customer budget only.
- Clamp implausibly broad configured maxima in code and display existing stored broad estimates through an operational estimate lens.

### Decision

Do not mutate production pricing data in this task. Cap extreme configured base maxima in the shared estimator when they exceed a conservative product-specific threshold, and have admin inquiry list/detail displays replace stored broad ranges with recalculated operational ranges when the stored maximum is clearly out of scale with the selected item details.

### Consequences

- Future simple custom cake inquiries no longer inherit the `$5,000` base maximum.
- Existing broad stored estimates display as useful triage ranges while preserving the customer budget separately.
- High-complexity item details can still raise the operational estimate above the base range.

## 2026-06-12 - Require Privileged Supabase Admin Key for Inquiry Writes

### Status

Accepted

### Context

The Netlify `/start-order` deployment accepted inquiry form data but failed during submission while public Supabase-backed reads such as the gallery still worked. The app supports multiple Supabase key environment variable names during the hosting migration.

### Options Considered

- Continue preferring `SUPABASE_SECRET_KEY` whenever it is present.
- Rename environment variables and require immediate Netlify dashboard cleanup only.
- Validate candidate server keys and select the first key that is actually privileged for server-side writes.

### Decision

Validate the server-side Supabase admin key before using it. Accept current `sb_secret_...` keys and legacy JWT keys whose payload role is `service_role`; reject publishable/public keys for admin writes and fall back to `SUPABASE_SERVICE_ROLE_KEY` when it is the privileged candidate.

### Consequences

- Netlify can tolerate a stale or mis-set `SUPABASE_SECRET_KEY` as long as `SUPABASE_SERVICE_ROLE_KEY` is correctly configured.
- Inquiry writes fail closed instead of attempting privileged inserts with a public key.
- Public browser Supabase reads remain unchanged.

## 2026-06-03 - Netlify Deployment Parity and Notification Strategy

### Status

Accepted

### Context

The site is currently deployed on Vercel with a Supabase backend for inquiry management. A migration to Netlify is requested. Netlify Forms was proposed for email notifications to avoid adding a transactional email dependency.

### Options Considered

- Complete switch to Netlify Forms (changes frontend architecture and validation).
- Send transactional emails via Resend/Postmark within the API route.
- Defer notification layer until Netlify deployment is fully verified.

### Decision

- Migrate to Netlify by ensuring parity first: add a minimal `netlify.toml` and update IP headers (`x-nf-client-connection-ip`) and URL resolvers (`.netlify.app`) to support deploy previews.
- Keep the current Supabase/admin inquiry architecture intact.
- Evaluate Netlify Forms during the Netlify migration; if it introduces too much friction or disrupts the API flow, fall back to an external transactional email provider (Resend/Postmark).

### Consequences

- The app remains deployable on Vercel and Netlify interchangeably for now.
- `start-order` functionality is preserved exactly as-is.
- Email delivery remains deferred until a firm choice is tested on Netlify.

## 2026-05-31 - Safe Route Match for Home Route (/admin)

### Status

Accepted

### Context

Adding `/admin` as the dashboard route caused the helper `isAdminHrefActive` to incorrectly match it for all `/admin/*` subroutes since they start with `/admin/`. This broke the shell active route indicators and titles.

### Options Considered

- Sort the match routing list by specificity descending.
- Update the helper `isAdminHrefActive` to only match `/admin` exactly when `href === "/admin"`.

### Decision

Modified the `isAdminHrefActive` helper in `src/lib/admin/navigation.ts` to return `pathname === "/admin"` when `href === "/admin"`.

### Consequences

- Highlights the active navigation tab correctly across all sub-pages under the admin panel (Dashboard, Inquiries, Orders, etc.).
- Keeps all other sub-route matches completely intact and robust.
- Compiles, typechecks, and builds successfully.

## 2026-05-31 - Implement Owner-Friendly Admin Dashboard (Phase 2)

### Status

Accepted

### Context

The Sweet Fork bakery owner is non-technical and needs to quickly understand what needs attention from a beautiful, calm dashboard instead of immediately land on a dense list of inquiries.

### Options Considered

- Continue redirecting `/admin` to `/admin/inquiries` directly.
- Build a generic analytics hub with charts and high-level summaries.
- Build a premium, mobile-first, and owner-friendly summary dashboard of active inquiries, upcoming event orders, and prominent operational quick actions.

### Decision

Adopted a luxurious, editorial dashboard using existing data-access helpers. The dashboard compiles active and archived counts, shows the most immediate items needing follow-up, and presents four beautiful quick action buttons for daily bakery workflows.

### Consequences

- Dramatically improves the administrative dashboard ease of use, landing on a clear, premium workspace.
- Safely uses existing read-only data fetching helpers, presenting zero database write or security header risks.
- Maintains full authentication protection, seamlessly redirecting unauthenticated staff to `/admin/login`.

## 2026-05-31 - Adopt shared agent operating docs

### Status

Accepted

### Context

The repo needed project agent operating instructions similar to the TrueHold Digital repo, adapted for The Sweet Fork v2. The task was documentation and repo-operations only, with no application/source code changes requested.

### Options Considered

- Keep all guidance only in `AGENTS.md`.
- Create separate root-level operating docs for roadmap, gates, handoff, decisions, and backlog.
- Copy the TrueHold Digital files verbatim.

### Decision

Use `AGENTS.md` as the primary agent contract and add root-level companion files: `GEMINI.md`, `ROADMAP.md`, `GATES.md`, `HANDOFF.md`, `DECISIONS.md`, and `BACKLOG.md`.

### Consequences

- Codex, Gemini, Antigravity, and future agents have a shared operating model.
- Existing Sweet Fork production-readiness guidance remains in `AGENTS.md`.
- Future substantive work should update `HANDOFF.md` and log durable decisions here.

## 2026-05-31 - Keep `main` production-only

### Status

Accepted

### Context

The user requested branch rules with `main` as production-only plus an integration/task branch workflow.

### Options Considered

- Continue working directly on `main`.
- Use only short-lived branches from `main`.
- Use a long-lived integration branch plus scoped task branches.

### Decision

Keep `main` production-only. Use `launch-readiness` as the recommended integration branch once created. Use scoped task branches such as `codex/<short-kebab-scope>`, `gemini/<short-kebab-scope>`, or `antigravity/<short-kebab-scope>` for individual work.

### Consequences

- Future app changes should not be committed directly to `main`.
- The integration branch still needs to be created if the user approves that workflow.
- Existing uncommitted changes on `main` must be handled carefully and not overwritten.

## 2026-05-31 - Keep Gemini instructions as a pointer

### Status

Accepted

### Context

The user asked for `GEMINI.md` to be a short pointer to `AGENTS.md` unless the repo already had a stronger Gemini-specific pattern. No existing Gemini file or stronger pattern was found.

### Options Considered

- Create a full duplicate Gemini operating guide.
- Keep `GEMINI.md` short and point to the shared rules.

### Decision

Create `GEMINI.md` as a short pointer to `AGENTS.md` plus the required reading set.

### Consequences

- Gemini stays aligned with shared project rules.
- Future Gemini-specific behavior can be added only if needed.

## 2026-05-31 - Preserve dirty audit baseline on task branch

### Status

Accepted

### Context

The mobile-first audit hardening work started with uncommitted application changes already present on `main`. The user explicitly asked to preserve the current dirty working tree as the baseline for implementation.

### Options Considered

- Move the current dirty tree onto a scoped task branch and continue in place.
- Create a clean worktree from `origin/main` and reimplement the audit work from scratch.

### Decision

Create and use `codex/mobile-first-audit-hardening` in the current checkout, preserving all existing uncommitted changes as the baseline.

### Consequences

- The task avoids overwriting or duplicating pre-existing audit work.
- The branch contains both pre-existing uncommitted changes and the new mobile-first hardening edits.
- No files are staged or committed unless the user explicitly asks.

## 2026-05-31 - Use Service structured data for product routes

### Status

Accepted

### Context

The product pages describe custom quoted bakery offerings, not fixed ecommerce products with checkout inventory.

### Options Considered

- Add `Product` structured data with starting prices.
- Add lightweight `Service` structured data for each product route.
- Skip product-route structured data.

### Decision

Use `Service` structured data for product routes, with The Sweet Fork as the bakery provider and Northern Utah service area context.

### Consequences

- Search engines receive clearer route context without implying fixed product checkout, inventory, or guaranteed pricing.
- Product pages remain aligned with the inquiry-first business model.

## 2026-05-31 - Standardize public brand name

### Status

Accepted

### Context

The mobile-first audit found inconsistent public usage of `Sweet Fork` and `The Sweet Fork`.

### Options Considered

- Keep both names depending on sentence flow.
- Standardize public-facing copy and metadata on `The Sweet Fork`.

### Decision

Use `The Sweet Fork` in public headings, body copy, alt text, metadata, social preview text, and structured data. Keep internal/admin shorthand only where it is not customer-facing.

### Consequences

- Public copy, metadata, and future content updates have a single brand standard.
- A concise brand style guide now documents the rule for future agents.

## 2026-06-03 - Conservative HSTS and CSP Header Refinement

### Status

Accepted

### Context

Baseline security headers were needed to harden the application before launch. However, overly aggressive HSTS configuration (using `includeSubDomains; preload`) on preview/staging domains (like `*.vercel.app`) can permanently force HTTPS for all subdomains, creating risks before the production domain configuration is finalized. Additionally, the existing pragmatic CSP correctly allows essential assets (Supabase images/storage, Next.js hydration, local development hot-reloads) and needs to be preserved to prevent customer-facing runtime errors.

### Options Considered

- Maintain aggressive HSTS (`includeSubDomains; preload`) and restrict CSP further.
- Adopt a conservative baseline HSTS (`max-age=31536000` only) and add standard `X-DNS-Prefetch-Control: on` while preserving the verified, error-free CSP rules.

### Decision

Implement the conservative baseline. Removed `includeSubDomains` and `preload` from HSTS, added `X-DNS-Prefetch-Control: on`, and verified that the CSP allows all routes (including `/`, `/gallery`, `/start-order`, and `/admin/login`) to function without console violations.

### Consequences

- Eliminates SSL/subdomain lockout risks on temporary preview URLs.
- Minimizes risk of broken image assets, font errors, or client-side form routing issues.
- Confirms production build, linting, typechecking, and browser screenshots succeed with zero regressions.

## 2026-06-03 - Defer Deployed Inquiry Email Notifications to Netlify Migration Planning

### Status

Accepted

### Context

During the deployed end-to-end inquiry test, customer submission and admin triage/archiving successfully worked, and notification event logs were successfully created. However, transactional email dispatch (to `thesweetfork@yahoo.com`) remains pending because no transactional email provider (such as Resend, Postmark, or SendGrid) is configured or integrated into the current Vercel setup.

### Options Considered

- Integrate a transactional email provider (e.g. Resend, Postmark) on Vercel immediately.
- Defer actual email notification delivery configuration until the planned migration to Netlify, where Netlify Forms and native Netlify notification triggers can be evaluated.

### Decision

Defer transactional email delivery integration until the Netlify migration.
- The admin dashboard (`/admin/inquiries`) remains the primary source of truth for incoming custom orders.
- Until the Netlify notification strategy is finalized, the bakery owner/admin must monitor the `/admin/inquiries` page manually.
- During Netlify migration, Netlify Forms should be evaluated as an email trigger/helper layer, not as a replacement for the existing Supabase database schema and admin workflow (unless all detailed product selections and custom multi-step fields can be fully preserved).
- If Netlify Forms does not integrate cleanly with the wizard's JSON payload or multi-step structure, we will revisit a clean transactional API provider integration (such as Resend or Postmark) directly in the Next.js app.
- Email notification delivery status is marked as a pending/deferred pre-launch cutover checklist item in the backlog.

### Consequences

- Avoids setting up unnecessary third-party accounts and environment secrets on Vercel that may change during the upcoming Netlify migration.
- Keeps deployment dependencies lean.
- Requires admin to manually poll the dashboard for new inquiries in the short term.
