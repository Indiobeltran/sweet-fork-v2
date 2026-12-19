# Decisions tab: Forky API contract

Server-only. All secrets live in Netlify env vars and are shared with Forky out of band.

| Env var | Used for |
|---|---|
| `FORKY_INTERNAL_SECRET` | Forky -> app. `Authorization: Bearer <secret>` on every `/api/internal/*` call. Missing or wrong: `401`. |
| `FORKY_WEBHOOK_URL` | App -> Forky. Where answer events are POSTed. Unset: nothing is sent; answers still save. |
| `FORKY_WEBHOOK_SECRET` | App -> Forky. Signs each webhook body. |

Links in responses use the host the request came in on, so a deploy preview returns preview links.
Test rows: send `"is_test": true` and start titles with `TEST`. They show a TEST label in the app.

## Inbound: Forky -> app

Rate limit: about 120 requests per minute per client (`429` above that).

### `POST /api/internal/decisions`
Create questions. A repeated `dedupe_key` returns the existing row unchanged (`created: false`).

```json
{ "decisions": [{
  "dedupe_key": "digest-2026-12-18-q1", "source": "digest", "is_test": false,
  "digest_date": "2026-12-18", "digest_number": 1, "inquiry_id": "<uuid or null>", "order_id": null,
  "title": "Aakash Gupta: 26 DIY cupcake kits", "question": "What should we do with Aakash?",
  "context": "Admin app says quoted.", "urgency": "today", "event_date": "2026-12-18",
  "options": [{ "letter": "A", "label": "I sent the quote" }, { "letter": "B", "label": "Take it" }]
}] }
```

`urgency`: `today | week | tidy`. Up to 6 options with unique letters. Without `expires_at`, the question
closes at the earlier of 5 days or 11:59 PM Mountain Time on `event_date` (5 days if the date has passed).

Response `201`: `{ "decisions": [{ "dedupe_key": "...", "id": "<uuid>", "url": "https://thesweetfork.com/admin/decisions/<uuid>", "created": true }] }`

Email buttons link to `<url>?pick=A`. Opening a link never saves; Melissa taps **Confirm**.

### `GET /api/internal/decisions`
Query: `status` (`open|answered|expired|canceled`), `kind` (`question|correction`), `unprocessed=1`,
`is_test=false` (hide TEST rows from Melissa's email), `since=<ISO time>` (by `updated_at`), `limit` (1-200, default 50).
`unprocessed=1` returns answered questions and corrections with `processed_at` empty.

### `PATCH /api/internal/decisions/<id>`
Send exactly one of:

| Body | Effect |
|---|---|
| `{ "processed": true }` / `false` | Sets or clears `processed_at` (answered rows only). A changed answer clears it again. |
| `{ "answer": { "letter": "B", "note": null } }` | Records a mailto quick reply. Saved with `answered_via: "email"`. Same rules as the app: closed questions refuse (`409`). The same answer twice is a no-op (`duplicate: true`). |
| `{ "cancel": true }` | Closes an open question. |
| `{ "update": { "title", "question", "context", "options", "urgency", "event_date", "expires_at" } }` | Edits an open question. |

### `GET /api/internal/site-changes`
Read-only change log for the site assistant. Query: `since`, `is_test`, `limit`.

## Outbound: app -> Forky webhook

`POST FORKY_WEBHOOK_URL`, 5 second timeout, never blocks or undoes her save. Failures are logged;
use `GET ...?unprocessed=1` as the safety net.

Headers:
- `Content-Type: application/json`
- `X-Forky-Event: decision.answered`
- `X-Forky-Event-Id: <uuid>`
- `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the exact raw body, key FORKY_WEBHOOK_SECRET>`

Verify the signature over the raw bytes before parsing, with a constant-time compare.

Events: `decision.answered`, `decision.changed`, `decision.undone`, `correction.created`.

```json
{
  "event": "decision.answered",
  "event_id": "<decision_events.id>",
  "sent_at": "2026-12-18T16:12:05.000Z",
  "decision": {
    "id": "<uuid>", "kind": "question", "source": "digest", "is_test": false,
    "digest_date": "2026-12-18", "digest_number": 1, "title": "...", "question": "...",
    "inquiry_id": "<uuid or null>", "order_id": null,
    "options": [{ "letter": "A", "label": "I sent the quote" }],
    "status": "answered", "answer_letter": "B", "answer_label": "Take it", "answer_note": null,
    "answered_at": "2026-12-18T16:12:04Z", "answered_by": "<profile uuid or null>",
    "answered_by_role": "owner", "answered_via": "email_link"
  }
}
```

**Safe to receive twice:** `event_id` is the same on any redelivery of one event. Store handled ids and ignore
repeats. A double tap on the same answer creates no new event. Treat an answer as final after about 1 minute:
Undo (8 seconds in the app, 60 seconds on the server) sends `decision.undone`, and a later change sends
`decision.changed` with a new `event_id`. No customer email, phone, or address is ever included.

`answered_via`: `app` (in the admin app), `email_link` (button in the email), `email` (mailto reply recorded by Forky).
`answered_by` is empty for `email` answers.

### Site assistant events (PR B)

Same headers and signature as above. The body always has `event`, `event_id`, `sent_at`, `id` (the `site_change_log` row) and `is_test`.

- `site_change.code_request`: Melissa asked for something the assistant cannot change (layout, photos, Terms, the order form…). Also has `request_text` and `summary` (a plain sentence for Brandon). The row's status is `awaiting_brandon`.
- `site_change.price_changed`: an approved change touched a price on the website (not Square, not orders). Also has `request_text`, `summary` and `changes`: `[{ field_id, label, before, after, price }]`.

### Order assistant events (PR C)

Same headers and signature. Sent after Melissa approves or undoes an "Update details" change.

- `order_change.applied` / `order_change.undone`. Body: `id` (the `order_change_log` row), `entity_type` (`inquiry` or `order`), `entity_id`, `note` (her raw words), `summary`, `changes`: `[{ field_id, label, before, after }]`, `confirm_reasons` (any of `status`, `payment`, `price`), `is_test`, `dry_run` (true on deploy previews, where nothing was written).
- When `confirm_reasons` includes `payment` or `price`, nothing in Square or the payments table changed; Forky should check.

### Photo events (PR D)

- `site_change.photo_published`: Melissa approved a photo on the live site. Body: `id` (the `site_change_log` row), `target` (placement key), `summary`, `request_text`, `is_test`.
