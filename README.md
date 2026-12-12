# Routine Command

Routine Command follows the theoretical effects of recorded Build and Avoid
behaviors throughout the day. Today shows those effects on a zero-centered
timeline alongside measured Apple Health data and daily adherence.

## Included in the MVP

- Boolean and quantitative habits
- At-least, at-most, between, and exact numeric targets
- Per-weekday schedules with visibly neutral rest days
- Optional, color-matched habits that do not lower adherence
- Versioned rules so target changes do not rewrite historical adherence
- One-tap daily completion and fast numeric entry
- Mood, productivity, optional energy, wake time, bedtime, and a short daily note
- Weekly habit grid and monthly consistency calendar
- 30-day adherence and wellbeing trends
- IndexedDB persistence with local-storage fallback
- Private Supabase authentication and cross-device sync
- JSON backup and restore
- Responsive desktop sidebar and mobile bottom navigation
- Installable PWA shell and offline asset cache
- Supabase Row Level Security that isolates every user's records
- Neutral day exemptions and allowance-day swaps
- Opt-in Web Push: evening Build check-ins, logged slips/skips, and evidence-based pattern nudges
- Configurable direct/relentless original challenges with short, sourced motivational quotes
- Build-only action badges; separate Avoid confirmations at day's end
- Persistent secured-day ring and an acknowledged completion receipt
- Theoretical operating-level chart, editable curves and timed occurrences
- Local Apple Health import, independent health data backup and dashboard preview

The app starts with editable daily yes/no habits for **15 min Read**,
**15 min Read Bible**, **BOM**, and **Cold**, alongside the existing examples.
It includes no example history.

## Run locally

```bash
npm install
npm run dev
```

Open <http://localhost:4175/>.

## Verify

```bash
npm test
npm run build
```

Preview the production build with:

```bash
npm run preview
```

## Structure

- `src/domain/` — dates, applicability, target evaluation, and adherence
- `src/data/` — starter data and browser persistence
- `src/state/` — mutations, rule versioning, imports, and persistence sequencing
- `src/views/` — one renderer per main application area
- `src/app.ts` — interaction routing, forms, backup, and restore
- `public/` — PWA manifest, icon, and service worker
- `tests/` — deterministic compliance tests
- `supabase/migrations/` — private cloud-state schema
- `supabase/functions/routine-command-push/` — authenticated push subscription and delivery service
- `scripts/configure-push.mjs` — first-time push credentials, through stdin into Supabase secrets and Vault

## Push notifications

The browser's permission prompt must be enabled from Settings → Command notifications.
On iPhone, use the installed Home Screen app on iOS 16.4 or later. The phone must
receive a real test push to confirm delivery; browser automation alone cannot
verify the owner's device.

The existing Supabase project runs a five-minute cron check. Slips and explicit
skips also request immediate dispatch after the state is synced. Quiet hours,
category toggles, exemptions, start dates, optional habits, and a four-per-device
daily cap apply. Delivery is deduplicated atomically in Postgres. Missing records
are called unconfirmed; they are never presented as proof of a skipped action.
Push permission and coaching preferences are opt-in; Daily Signals are excluded.
Icon badge counts include only outstanding required Build actions, even on an
Avoid-slip notification. Avoid habits still need an explicit successful check-in
to secure the day. Optional habits and Daily Signals never block closure. The
secured-day receipt is derived from saved entries, so it survives reload and sync
without locking you out of correcting a log.

First deployment uses the linked Routine Command project only:

```bash
npx supabase db push --linked
node scripts/configure-push.mjs
npx supabase functions deploy routine-command-push --project-ref xevhawcjknatepvsigyf --use-api
```

The setup helper preserves existing VAPID keys, stores no private key files, and
feeds credentials into CLI stdin. Function JWT verification is disabled at the
gateway because scheduled jobs use a separate Vault credential. The function
itself verifies user JWTs for all subscription, dispatch, and test operations;
only public VAPID configuration is anonymous. Push endpoints are restricted to
known browser push services. Private subscription and delivery tables are not
accessible to browser roles. Do not deploy with `--prune` or modify other projects.

## Compliance semantics

Unscheduled and future days never count against adherence. A scheduled past day
without a successful entry is missed. Today stays pending until it is completed
or the local day ends. Numeric values remain visible even when they do not meet
their target.

Changing a schedule, target, recording type, or unit creates a rule boundary
effective on the current day. Existing historical dates continue to use the
rule that was active then.

## Storage and sync

Routine Command remains local-first: records are stored immediately in the
browser's existing IndexedDB database named `tracker-local`, so prior Daymark data
is retained. When a user signs in with a secure email link, the current local
state is adopted by Supabase and kept in sync across devices. Row Level Security
limits each cloud record to its authenticated owner. Authentication sessions use
first-party cookies so supported iPhones retain sign-in when the app is added to
the Home Screen.

## Operating level

**Earn the lift. Don’t borrow the high.** A Build occurrence dips first and lifts
later. A recorded Avoid occurrence has the opposite sign. Successfully staying
clear adds no occurrence. The displayed level sums timestamped behavior effects
and can carry across midnight. The dashed line projects the remaining effects of
already recorded behavior. The chart keeps a fixed ±40 point axis. The reported
value includes any effect beyond the chart limits.

In **Habits → Edit → Operating-level curve**, adjust the immediate magnitude,
immediate duration, gap, delayed duration, and decay. In each phase, with
elapsed fraction `u`, the magnitude is `peak × (1 − u)^decay`. Its area is
`peak × duration / (decay + 1)`. The delayed peak is therefore
`immediate peak × immediate duration / delayed duration` for equal opposing
areas. The initial 12-point curve decays over 35 minutes, waits 15 minutes, and
has a 300-minute delayed phase (exponent 1.5). These are provisional defaults.

Current-day Build completions, Avoid slips, and positive numeric entries gain an
occurrence at the time of logging. **Log behavior** adds repeat or backdated
occurrences without changing the daily check-in. Edit an occurrence on the
timeline to correct time, intensity or recorded duration. Intensity scales both
phases. Recorded session duration is context. Each occurrence stores its own curve
version, timestamp, time zone and offset. Existing date-based records without
confirmed occurrence times continue to count toward adherence.

## Apple Health import

In Health on iPhone, open your profile and tap **Export All Health Data**.
Unzip in Files and select `export.xml` under **Settings → Apple Health**.
The importer streams XML and retains the supported records in memory for one
atomic save. It accepts heart rate, resting HR, SDNN HRV, sleep stages, steps,
active and basal energy, workouts, dietary energy and nutrients, respiratory
rate, oxygen saturation, weight, and Apple exercise time. Original timestamps,
offsets, units, and metadata stay with the sample. Historical days use the
viewing device’s time zone, and sleep is credited to the date a sleep session ends.

The dashboard uses one source per step or workout total. For overlapping
intervals from that source it prioritizes finer intervals and prorates uncovered
parts of longer intervals. Heart rate ranges use the latest recorded source.
Dietary energy and macros use one source per day. Net energy requires active and
basal energy from the same device, ≥95% basal time coverage through the same
window, and recorded intake. Nutrition exports may summarize a meal at a
source-assigned time. Exercise minutes use reported workout duration.

Health data is stored locally in this browser, outside Supabase and the habit
backup. Use **Export health backup** for a full JSON copy, **Export a date range**
for selective JSON or CSV, and **Import Shortcut JSON or restore backup** to
merge JSON samples into another browser.
Repeat imports skip known sample IDs or matching record details. A sample with
the same UUID and a newer explicit `modifiedDate` updates the saved record.
Apple Health XML does not reliably identify edits under a new ID or deleted
records. To remove those stale records, clear local health history and import a
fresh export.

### iPhone Shortcut sync

Routine Command can ingest a recent Apple Health batch from a Shortcut using the
iPhone clipboard. The one-time setup takes place in the Shortcuts app and
**Settings → Apple Health**. After setup, daily use requires no export or file.

1. In Shortcuts on your iPhone, create a Shortcut named **Routine Command Health**.
2. Add **Find Health Samples**. Start with **Heart Rate** and a **Start Date is
   in the last 48 hours** filter. Give the Shortcut permission to read from Health
   when iOS asks. A rolling window means a late upload can include recent missed data.
3. Add **Repeat with Each** over the found health samples. Format the sample’s
   start and end dates as ISO 8601 with their offsets
   (custom format `yyyy-MM-dd'T'HH:mm:ssXXX`). Create a **Dictionary** for each
   reading using the fields below. Use the sample details for source, value, and
   unit. Add the dictionary to a variable named **Samples**.
4. After the repeat, create the outer **Dictionary** with `version` set to the
   number `1`, `format` set to the text below, and `samples` containing your
   **Samples** variable. Convert the dictionary to JSON text with **Get Text from Input**.
5. Use **Copy to Clipboard** on the JSON text. Turn on **Local Only**. Set
   **Expire At** to a reasonable deadline after the scheduled run. Keep
   samples out of Shortcut URLs and leave iCloud storage out of the handoff.
6. In Routine Command, open **Settings → Apple Health → Enable**. Run your Shortcut
   once. Return to Routine Command and tap **Sync Apple Health** at the top of
   Today. If iOS displays its paste control, tap **Paste**.
7. After that first import succeeds, add a **Time of Day** personal automation in
   Shortcuts to run **Routine Command Health**. Choose **Run Immediately** if offered.
   The automation prepares the batch. The in-app Sync button imports it.

```json
{
  "format": "routine-command-health-transfer",
  "version": 1,
  "samples": [{
    "type": "HKQuantityTypeIdentifierHeartRate",
    "sourceName": "Example watch",
    "startDate": "2026-12-12T09:30:00-08:00",
    "endDate": "2026-12-12T09:30:00-08:00",
    "value": "72",
    "unit": "count/min"
  }]
}
```

Add other **Find Health Samples** actions and repeat the same mapping for the
types your iPhone exposes. Use `HKQuantityTypeIdentifierDietaryEnergyConsumed`
with `kcal` for dietary energy and `HKQuantityTypeIdentifierStepCount` with
`count` for steps. Preserve creation date, device, and UUID when Shortcuts
provides them. Keep the payload below 4 MiB by shortening the rolling window
if needed.

Verify on your iPhone while unlocked first. Check the reading and source in
Today. Then lock the phone for a scheduled run, unlock it, and tap Sync. Native
Health permissions and source availability determine which readings are exported.
This connection stays in your browser storage and can be disabled independently
of habit sync. Keep the XML route for larger historical imports.
