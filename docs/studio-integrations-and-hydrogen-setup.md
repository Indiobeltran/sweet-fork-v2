# Sweet Fork Studio Integrations & Local Hydrogen Setup

This runbook walks through connecting the three `$0/month` external integrations that power **Sweet Fork Studio** (`/admin`) plus local Hydrogen (`flash_lite`) background polish on Brandon's Mac.

> [!IMPORTANT]
> **Security & Privacy Guardrails**
> - Store service-account JSON files and local `.env.local` secrets strictly outside Git. Never commit API tokens, webhook signature keys, or private keys.
> - **Availability Hold (`CAL-9`)**: Studio blackout dates, Google Calendar reconciliation, and `site.booking-notice` operate strictly inside `/admin` for Melissa's kitchen schedule and Skylight display. They **never** block or alter public `/start-order` inquiry dates.

---

## 1. Square Free API (`$0/mo`) + Live Payment Webhook

Sweet Fork Studio uses Square's free Invoices & Orders REST v2 API so Melissa can price an inquiry on `/admin` (`Board`), push a `DRAFT` invoice (with automatic 50% deposit + balance split) straight to Square, and automatically advance orders onto the `Baking` schedule when a client pays.

### Step-by-Step Setup

1. Sign in to the [Square Developer Console](https://developer.squareup.com/apps) with The Sweet Fork's Square account and create an application named **Sweet Fork Studio**.
2. Open the **Credentials** tab, switch to **Production** (or test in **Sandbox** first), and copy your **Access Token**.
3. Open the **Locations** tab and copy the primary **Location ID** for Centerville, UT.
4. Open **Webhooks → Subscriptions** in the Square Developer Console and click **Add subscription**:
   - **Notification URL**: `https://thesweetfork.com/api/webhooks/square`
   - **API Version**: latest stable Square v2 version
   - **Events to subscribe**:
     - `invoice.payment_made`
     - `invoice.updated`
     - `invoice.canceled`
5. Copy the generated **Signature Key** from that webhook subscription.
6. Add the variables to Netlify Environment Variables (and local `.env.local` for local testing):

```bash
SQUARE_ENVIRONMENT="production"
SQUARE_ACCESS_TOKEN="EAAAl..."
SQUARE_LOCATION_ID="L..."
SQUARE_WEBHOOK_SIGNATURE_KEY="..."
```

---

## 2. Google Calendar ↔ Home Skylight Family Calendar Sync

Orders pushed from `/admin/calendar` (or locked onto `Baking` on `/admin`) publish directly to **Melissa's Order Google Calendar**, which automatically appears on the home **Skylight Family Calendar**—and `Reconcile GCal` links Melissa's handwritten Google Calendar entries (such as `"Hannah 30th bday cake 11am"`) back to Studio orders without creating duplicates.

### Step-by-Step Setup

1. **Create or select Melissa's Order Calendar in Google Calendar**:
   - In Google Calendar (on desktop), open **Settings → Settings for my calendars**, select Melissa's dedicated bakery/order calendar (or create one named `Sweet Fork Orders`), and scroll to **Integrate calendar** to copy the **Calendar ID** (e.g., `...@group.calendar.google.com`).
2. **Connect that Google Calendar to the Skylight Frame/Calendar**:
   - In the **Skylight mobile app**, open your family calendar device → **Sync** → **Google Calendar**, sign in with Melissa's Google account, and toggle on `Sweet Fork Orders` so every synced pickup and delivery appears automatically on the kitchen wall.
3. **Enable Google Calendar API & create a Service Account (`$0`)**:
   - In [Google Cloud Console](https://console.cloud.google.com/), select your Sweet Fork project and enable the **Google Calendar API** (`APIs & Services → Library → Google Calendar API`).
   - Go to **IAM & Admin → Service Accounts → Create Service Account** (e.g., `sweet-fork-calendar-sync`). No project-wide IAM role is needed.
   - Open the new service account → **Keys → Add Key → Create new key (JSON)** and save it outside the repository at:
     `$HOME/.config/sweet-fork-studio/google-calendar-service-account.json` (`chmod 600`).
4. **Share Melissa's Order Calendar with the Service Account**:
   - Back in Google Calendar → **Settings for `Sweet Fork Orders` → Share with specific people or groups**, click **Add people and groups**, paste the service account's `client_email` (`...@...iam.gserviceaccount.com`), and choose **Make changes to events**.
5. **Configure Environment Variables**:
   - **Local Mac (`.env.local`)**:
     ```bash
     GOOGLE_CALENDAR_ID="your-calendar-id@group.calendar.google.com"
     GOOGLE_CALENDAR_CREDENTIALS_PATH="$HOME/.config/sweet-fork-studio/google-calendar-service-account.json"
     ```
   - **Netlify Production Environment Variables** (inline credentials—no file upload needed):
     ```bash
     GOOGLE_CALENDAR_ID="your-calendar-id@group.calendar.google.com"
     GOOGLE_CALENDAR_CLIENT_EMAIL="sweet-fork-calendar-sync@your-project.iam.gserviceaccount.com"
     GOOGLE_CALENDAR_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
     ```

---

## 3. Google Reviews Sync via Google Places API (New) — Recommended (`$0/mo` Free Tier)

`/admin/website` (`Google Reviews` tab) syncs 5-star Google reviews, matches reviewers to clients in `/admin/studio` (awarding a gold `5-Star Reviewer` badge), and lets Melissa 1-tap publish concise carousel excerpts while preserving full verbatim reviews. Because Google's GBP Management API restricts single-location small businesses, **Places API (New)** is the recommended zero-approval sync path (free within Google's 1,000 monthly calls):

### Step-by-Step Setup

1. **Enable Places API (New) in Google Cloud Console:**
   - Open your Sweet Fork Google Cloud project → **APIs & Services → Library** → search **`Places API (New)`** → click **Enable** (link a billing account under **Billing** first if prompted, and optionally add a `$1` budget alert).
2. **Create a Locked-Down API Key (`GOOGLE_PLACES_API_KEY`):**
   - Go to **APIs & Services → Credentials → + Create Credentials → API key**.
   - Name it `sweet-fork-places-reviews`, set **API restrictions** to **ONLY `Places API (New)`**, keep **Application restrictions** set to **None** (for server-side Netlify Functions), and click **Create**.
3. **Copy Your `Place ID` (`GOOGLE_PLACES_PLACE_ID`):**
   - Open Google's [Place ID Finder](https://developers.google.com/maps/documentation/places/web-service/place-id), search `The Sweet Fork Centerville UT`, and copy the `ChIJ...` Place ID.
4. **Add to `.env.local` and Netlify:**

```bash
GOOGLE_PLACES_API_KEY="AIza..."
GOOGLE_PLACES_PLACE_ID="ChIJ..."
```

5. **Historical Reviews Import:** Use the **Import Google Reviews JSON** helper on `/admin/website` → `Google Reviews` once for older historical reviews; subsequent Places API (New) syncs automatically merge new incoming reviews without overwriting historical or curated excerpts, and automatically generate Melissa's direct Google Review request link (`writereview?placeid=...`).

---

## 4. Local Hydrogen (`flash_lite`) Automation via Antigravity `/schedule`

Every public inquiry already receives an **instant `$0` deterministic Layer-1 intake review** (`src/lib/inquiries/intake-review.ts`) at submission time in Netlify—zero LLM API keys or cloud token bills required.

For nuanced free-text polish, ambiguous handwritten Google Calendar title matching, and 1–2 sentence GBP review excerpt compression, `scripts/studio/hydrogen-sync.mjs` runs locally on Brandon's Mac using the Hydrogen (`flash_lite`) tier included in Brandon's Antigravity subscription, with automatic deterministic fallback if Antigravity is closed or offline.

### Manual CLI Usage

By default, `hydrogen-sync.mjs` runs in **safe dry-run mode** (zero database writes). Pass `--apply` to persist updates to Supabase:

```bash
# Dry-run all three tasks (intake, calendar, reviews)
node --env-file=.env.local scripts/studio/hydrogen-sync.mjs

# Dry-run a single task with JSON output
node --env-file=.env.local scripts/studio/hydrogen-sync.mjs --task=intake --json
node --env-file=.env.local scripts/studio/hydrogen-sync.mjs --task=calendar --limit=25
node --env-file=.env.local scripts/studio/hydrogen-sync.mjs --task=reviews

# Apply updates back to Supabase
node --env-file=.env.local scripts/studio/hydrogen-sync.mjs --task=all --apply
```

### Automating with Antigravity `/schedule`

1. Open Antigravity in your `sweet-fork-v2` repository root.
2. Run `/schedule` in chat and configure a recurring local background schedule (for example, every 2 hours during daytime studio hours `0 8-20/2 * * *`):
   - **Model tier**: `flash_lite` (Hydrogen)
   - **Instruction**:
     > Run `node --env-file=.env.local scripts/studio/hydrogen-sync.mjs --task=all --apply --json` in the `sweet-fork-v2` workspace and report only counts of updated intake reviews, matched Google Calendar events, and compressed Google reviews (never print secrets or customer PII).
3. If Brandon's Mac is asleep, Netlify + `/admin` continue operating 100% independently using the built-in deterministic Layer-1 rules.
