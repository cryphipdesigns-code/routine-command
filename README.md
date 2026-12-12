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

### iPhone Shortcut file handoff

Use **Find Health Samples** in Shortcuts for a small recent window (start with
Heart Rate and the last 48 hours). In **Repeat with Each**, build a Dictionary
per sample with the fields below. Format sample dates as ISO 8601 including the
offset (`yyyy-MM-dd'T'HH:mm:ssXXX`). Use the action’s sample details for each
value, unit, and source. If the action lacks a type or source detail, verify it in
Health before assigning a source. Preserve creation date, device, and UUID when
Shortcuts exposes them. Add each dictionary to a list and put that list in the
`samples` field of the outer Dictionary. Save the JSON as a file in **On My iPhone**
and select it from **Settings → Apple Health → Import Shortcut JSON or restore backup**.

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

The app-side interface is tested. Actual Edge and MyFitnessPal availability,
locked device extraction and background transfer into the installed PWA need
on-device validation. Test first with the phone unlocked, check the file’s
sample source and time in Today, then run the Shortcut from a Time of Day
automation with the phone locked and compare the file timestamp and contents.
The current file handoff still requires selecting the file in Routine Command.
