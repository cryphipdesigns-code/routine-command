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

### Automatic sync (optional, free)

Install [PulsHealth](https://apps.apple.com/us/app/pulshealth/id6757657354) on
your iPhone, without buying Pro or signing up for their cloud. In Routine
Command, sign in and open **Settings → Apple Health → Automatic sync**. Create
and open the pairing link on your iPhone. In PulsHealth under **Raw Samples →
Edit**, allow and select Sleep Stages, Dietary Energy, Active Energy, Resting
Energy and Workouts. Tap **Apply & Start Sync**. Routine Command checks for new
readings on open and while visible;
the Apple Health button on Today can also check immediately. iOS decides when
background uploads run, so they may not be immediate. The free plan backfills
up to 30 days and supports these five types.

The sync bridge accepts only these five kinds of samples. It does not keep GPS
routes, app profiles, or extra sample metadata. Recent readings are private to
the signed-in Routine Command account; old readings are removed on subsequent
uploads. Disconnecting revokes the pairing link and deletes all of its server
readings. This does not touch Apple Health or anything imported locally via ZIP.

### No account or companion app: ZIP import

In Health on iPhone, open your profile, tap **Export All Health Data**, and save
the ZIP to Files. In Routine Command, open **Settings → Apple Health → Import
Apple Health export** and pick the ZIP as-is. No Shortcut or subscription is
needed. To refresh data, export again and select the new file. A standalone
`export.xml` still works. The importer streams only the main XML and retains
the supported records in memory for one atomic save. It accepts heart rate,
resting HR, SDNN HRV, sleep stages, steps,
active and basal energy, workouts, dietary energy and nutrients, respiratory
rate, oxygen saturation, weight, and Apple exercise time. Original timestamps,
offsets, units, and metadata stay with the sample. Historical days use the
viewing device’s time zone, and sleep is credited to the date a sleep session ends.

The dashboard uses one source per step or workout total. For overlapping
intervals from that source it prioritizes finer intervals and prorates uncovered
parts of longer intervals. Heart rate ranges use the latest recorded source.
Dietary energy and macros use one source per day. Calories expended combines active
and resting energy from the same source/device, with at least 95% resting coverage
through the displayed period. Calorie balance is consumed minus expended and needs
intake within that same period. Workout calories are the active calories recorded
on the individual workout and are already represented in daily active energy.

On the importing device, Daily Signals fills in unentered sleep start, wake time,
and calories consumed. It pairs the longest sleep session's times with the date
you wake up. Sleep duration counts actual asleep time, including any other sleep
sessions ending that day. Scheduled yes/no Exercise check-ins are credited when a
workout starting that date is imported. Manual inputs and day exceptions take
precedence, and a missing reading cannot confirm an Avoid or mark exercise done.

Imported files are stored locally in this browser, outside Supabase and the
habit backup. Use **Export health backup** for a local JSON copy, **Export a date range**
for selective JSON or CSV, and **Import Shortcut JSON or restore backup** to
merge JSON samples into another browser.
Repeat imports skip known sample IDs or matching record details. A sample with
the same UUID and a newer explicit `modifiedDate` updates the saved record.
Apple Health XML does not reliably identify edits under a new ID or deleted
records. To remove those stale records, clear local health history and import a
fresh export.

### Legacy iPhone Shortcut sync (optional)

**To connect the Shortcut you already made**, call it **Routine Command Health**
and open **Settings → Apple Health → Existing iPhone Shortcut → Enable** in
Routine Command on the iPhone.
Tap **Run iPhone Shortcut**, then return and tap **Sync Apple Health**. Choose
**Paste** if iOS asks. Running the Shortcut copies the output. The Sync button
imports it, reports the reading types received, and updates Today. You can also
paste into the text box in the Apple Health settings card and tap **Import pasted
result**. The same box appears on Today when you tap **Sync Apple Health**.

**If your Shortcut already calculates today’s food calories**, copy the total,
paste it into Routine Command, and tap **Import pasted result**. The app previews
a single number, a total like `1450 kcal`, or the sum of a list of kcal entries.
It uses today's date when you confirm an undated paste.
For a dated result that can import directly through Sync, put that total in
a Text action as `RC Calories|2026-12-15|1450`, replacing the date and number with
your Shortcut variables. Use **Format Date** on **Current Date** with `yyyy-MM-dd`.
Send that Text to **Copy to Clipboard** with **Local Only** on. This sends one
daily total in kcal. A new total for the same date replaces the earlier total.
The app uses that total only if it has no individual meal entries for the date.
For sleep, energy expenditure, and workouts, use the sample format below.

**Shortcut output.** In **Find Health Samples**, look back at least 48 hours so
the query includes yesterday evening. For each result, create a Dictionary with
`type` from the table below, `sourceName` from Source, `startDate` and `endDate`
formatted as `yyyy-MM-dd'T'HH:mm:ssXXX`, and `value` and `unit` from the sample.
Repeat for each reading type and append the dictionaries to one `Samples` list.
In the last Dictionary set `format` and `version` as shown and set `samples` to
that list. Feed **Get Text from Input** into **Copy to Clipboard** with
**Local Only** on. For the first test, add **Quick Look** with the same text
to see exactly what was copied. Remove Quick Look before scheduling the Shortcut.

| Health reading | `type` value | Sample fields |
| --- | --- | --- |
| Sleep | `HKCategoryTypeIdentifierSleepAnalysis` | Use the stage as `value`, such as `Core`, `Deep`, `REM`, or `Asleep`. Omit `unit`. |
| Dietary Energy / food calories | `HKQuantityTypeIdentifierDietaryEnergyConsumed` | `value` and `unit` such as `kcal`. Health needs a food log source that writes dietary energy. |
| Active Energy | `HKQuantityTypeIdentifierActiveEnergyBurned` | `value` and `unit` such as `kcal`. |
| Resting Energy | `HKQuantityTypeIdentifierBasalEnergyBurned` | `value` and `unit` such as `kcal`. Use the same Watch/Health source as Active Energy where possible. |
| Workouts, if your Shortcut exposes workout records | `HKWorkoutTypeIdentifier` | Use `workoutActivityType` (e.g. `Running`), `duration` with `durationUnit` (`min` or `s`), and the workout's active calories as `totalEnergyBurned` with `totalEnergyBurnedUnit` (`kcal`). Keep `sourceName` and both dates. |

```json
{
  "format": "routine-command-health-transfer",
  "version": 1,
  "samples": [{
    "type": "HKCategoryTypeIdentifierSleepAnalysis",
    "sourceName": "Example watch",
    "startDate": "2026-12-11T23:10:00-08:00",
    "endDate": "2026-12-12T06:50:00-08:00",
    "value": "Asleep"
  }]
}
```

**Workouts.** Exercise Minutes and the daily Active Energy total cannot identify
individual workouts. If the iPhone does not expose a workout-reading action, the
existing Apple Health XML import is the fallback for per-workout calories. The
sync will still import sleep and daily calories on their own.

**After the first successful run**, a **Time of Day → Run Immediately** personal
automation can prepare the clipboard whenever Apple permits the Shortcut to read
Health. Verify a scheduled run on your phone before relying on it. Health may be
unavailable while the phone is locked. A tap on **Sync Apple Health** is still
required to import the clipboard. If a later copy replaces the batch, run the
Shortcut again. Keep the transfer below 4 MiB and preserve the source's device,
creation date, or UUID when available and consistent across successive runs.
