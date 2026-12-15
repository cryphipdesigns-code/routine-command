import type { AppState, Comparator, CurveParameters, ExerciseDetails, Habit, HabitDraft, HabitDirection, InputType, NotificationSettings } from "./types";
import { CloudSyncController, type CloudSyncSnapshot, type HealthConnection } from "./data/cloud-sync";
import { clearHealthSamples, exportHealthSamples, loadHealthDay, saveHealthSamples } from "./data/health-repository";
import { currentPushSubscription, enablePushNotifications, pushSupportMessage, removeDevicePush, sendTestPush } from "./data/push-notifications";
import { evaluateHabitDay, ruleForDate } from "./domain/compliance";
import { addDays, dateRange, dayName, endOfMonth, endOfWeek, formatShortDate, parseDateKey, startOfMonth, startOfWeek, toDateKey, todayKey } from "./domain/dates";
import { combineHealthReadings, metric, parseAppleHealthExport, parseHealthJson, parseShortcutCalorieTotal, plainShortcutCalories, summarizeHealthDay, type HealthDay, type HealthSample } from "./domain/health";
import { withHealthCheckins } from "./domain/health-checkins";
import { curveFields, provisionalCurve, validCurve } from "./domain/operating";
import { buildAccountabilityNotice, defaultNotifications, type AccountabilityNotice } from "./domain/notifications";
import { timeSignalStatus } from "./domain/signals";
import {
  isDaySecured,
  isRecoveryCompletion,
  momentumSummary,
  remainingRequiredToday,
} from "./domain/momentum";
import { TrackerStore } from "./state/store";
import { escapeHtml, icon } from "./ui";
import { renderCloudSync } from "./views/settings";
import { exceptionScheduleText, renderExceptionModal } from "./views/exceptions";
import { renderDayReceipt } from "./views/day-receipt";
import { renderHealthConnection, renderHealthDay, renderHealthSettings, renderHealthStatus, renderPhysiology } from "./views/health";
import { dashboardTimeline, localTimestamp, plotX, renderCurveEditor, renderCurvePreview, renderOccurrenceEditor, renderOperatingHero } from "./views/operating";
import { renderShell, renderSyncStatus } from "./views/shell";

const HABIT_COLORS = [
  "#3867d6",
  "#0f9f82",
  "#d97706",
  "#db5c5c",
  "#7c5ce0",
  "#2485a8",
  "#c13f75",
  "#64748b",
  "#7a5c3e",
  "#65a30d",
];

const healthShortcutKey = "routine-command-health-shortcut-v1";
const healthShortcutLimit = 4 * 1024 * 1024;
const calorieFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const HABIT_COLOR_NAMES: Record<string, string> = {
  "#3867d6": "Command blue",
  "#0f9f82": "Emerald",
  "#d97706": "Amber",
  "#db5c5c": "Coral",
  "#7c5ce0": "Violet",
  "#2485a8": "Ocean",
  "#c13f75": "Berry",
  "#64748b": "Slate",
  "#7a5c3e": "Walnut",
  "#65a30d": "Leaf",
};
const HABIT_ICONS = [
  "target",
  "book-open",
  "sun",
  "activity",
  "dumbbell",
  "flame",
  "apple",
  "droplet",
  "snowflake",
  "moon",
  "heart",
  "shield",
  "ban",
  "wine",
  "wallet",
  "footprints",
  "brain",
];
const HABIT_ICON_NAMES: Record<string, string> = {
  target: "Target",
  "book-open": "Open book",
  sun: "Sun",
  activity: "Activity",
  dumbbell: "Dumbbell",
  flame: "Flame",
  apple: "Apple",
  droplet: "Droplet",
  snowflake: "Snowflake",
  moon: "Moon",
  heart: "Heart",
  shield: "Shield",
  ban: "Prohibited symbol",
  wine: "Wine glass",
  wallet: "Wallet",
  footprints: "Footsteps",
  brain: "Mind",
};

export class TrackerApp {
  private modalHabitId: string | null = null;
  private exceptionContext: { habitId: string; localDate: string } | null = null;
  private pullStartY: number | null = null;
  private pullDistance = 0;
  private isRefreshing = false;
  private pushBusy = false;
  private pushDeviceMessage = "Checking this device…";
  private renderPending = false;
  private pointerInProgress = false;
  private calendarTimer: number | null = null;
  private renderedContext = "";
  private healthBusy = false;
  private healthMessage = "";
  private healthPanelRequest = 0;
  private healthLastImport: string | null = null;
  private healthLastSource: "file" | "shortcut" = "file";
  private healthShowPaste = false;
  private healthShowResult = false;
  private healthClipboardRequest = 0;
  private healthDays = new Map<string, HealthDay>();
  private healthShortcutEnabled = false;
  private healthCloudUser: string | null = null;
  private healthConnection: HealthConnection | null = null;
  private healthPairLink: string | null = null;
  private healthPairMessage = "";
  private healthPairBusy = false;
  private healthCloudCache: { key: string; samples: HealthSample[] } | null = null;
  private healthCloudChecked = 0;
  private healthCloudPending: Promise<boolean> | null = null;
  private preview = false;
  private fullDay = false;
  private occurrenceId: string | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly store: TrackerStore,
    private readonly cloudSync: CloudSyncController,
  ) {}

  start(): void {
    try {
      this.healthShortcutEnabled = localStorage.getItem(healthShortcutKey) === "enabled";
    } catch { /* The Shortcut remains opt-in if browser preferences are inaccessible. */ }
    this.store.refreshCalendarDay();
    this.openNotificationDate();
    this.store.subscribe(() => {
      this.render();
      void this.updateAppBadge();
    });
    this.cloudSync.subscribe((snapshot) => this.updateCloudSync(snapshot));
    this.root.addEventListener("click", (event) => {
      const active = document.activeElement;
      // Safari buttons need not take focus. Finish the time edit when another
      // part of the app is tapped, without closing clicks inside its own field.
      if (active instanceof HTMLInputElement && active.type === "time" && event.target instanceof Node && !active.closest(".time-control-field")?.contains(event.target)) active.blur();
      this.handleClick(event);
      this.flushDeferredRender(true);
    });
    this.root.addEventListener("pointerdown", () => { this.pointerInProgress = true; });
    const finishPointer = () => {
      this.pointerInProgress = false;
      // Let the subsequent click use its original target before rebuilding.
      window.setTimeout(() => this.flushDeferredRender(), 0);
    };
    window.addEventListener("pointerup", finishPointer);
    window.addEventListener("pointercancel", finishPointer);
    this.root.addEventListener("input", (event) => {
      const input = event.target;
      if (input instanceof HTMLTextAreaElement) {
        this.updateShortcutCaloriePreview(input);
        return;
      }
      if (!(input instanceof HTMLInputElement)) return;
      if (input.type === "time") this.saveTimeInput(input);
      if (input.hasAttribute("data-health-hour")) this.selectHealthHour(input.value);
      if (input.closest("#habitForm") && (input.name === "direction" || curveFields.some(({ key }) => key === input.name))) {
        this.updateCurvePreview();
      }
    });
    this.root.addEventListener("focusout", (event) => {
      if (event.target instanceof HTMLInputElement && event.target.type === "time") {
        this.saveTimeInput(event.target);
        queueMicrotask(() => this.flushDeferredRender());
      } else if (event.target instanceof HTMLTextAreaElement && event.target.closest("[data-health-shortcut-paste]")) {
        queueMicrotask(() => this.flushDeferredRender());
      }
    });
    this.root.addEventListener("change", (event) => this.handleChange(event));
    this.root.addEventListener("submit", (event) => this.handleSubmit(event));
    this.root.addEventListener("keydown", (event) => {
      if (this.root.querySelector(".day-secured-celebration")) {
        if (event.key === "Escape") { event.preventDefault(); this.dismissDayReceipt(); }
        if (event.key === "Tab") { event.preventDefault(); this.root.querySelector<HTMLButtonElement>('[data-action="dismiss-day-receipt"]')?.focus(); }
        return;
      }
      if (event.key === "Escape") this.closeModal();
      if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "time") event.target.blur();
    });
    window.addEventListener("online", () => this.updateOnlineStatus());
    window.addEventListener("offline", () => this.updateOnlineStatus());
    window.addEventListener("focus", () => this.refreshCalendar());
    window.addEventListener("pageshow", () => this.refreshCalendar());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.refreshCalendar();
    });
    window.addEventListener("touchstart", (event) => this.handlePullStart(event), { passive: true });
    window.addEventListener("touchmove", (event) => this.handlePullMove(event), { passive: true });
    window.addEventListener("touchend", () => this.handlePullEnd(), { passive: true });
    window.addEventListener("touchcancel", () => this.cancelPullRefresh(), { passive: true });
    this.render();
    void this.updateAppBadge();
    void this.updatePushDeviceStatus();
    this.refreshCalendar();
    window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      this.updateOperatingClock();
      if (this.healthConnection) void this.checkHealthConnection();
    }, 30_000);
  }

  private render(): void {
    // Native mobile time pickers emit changes for individual wheel/segment edits.
    // Keep the actual input connected until editing finishes, even during sync.
    if (this.editingHealthPasteOrTime() || this.pointerInProgress) {
      this.renderPending = true;
      return;
    }
    this.renderPending = false;
    const openExerciseDetails = new Set(
      Array.from(this.root.querySelectorAll<HTMLDetailsElement>("[data-exercise-details][open]"))
        .map((details) => details.dataset.exerciseDetails)
        .filter((id): id is string => Boolean(id)),
    );
    // Pointer and time-input edits can defer a render until after an effect was
    // shown. Keep its actual root so neither the effect nor its timer is lost.
    const state = this.store.snapshot;
    const context = `${state.activeView}:${state.selectedDate}:${state.reviewAnchor}:${state.reviewMode}:${state.settings.weekStartsOn}:${this.preview}:${this.fullDay}`;
    const sameContext = this.renderedContext === context;
    const effects = sameContext
      ? ["celebrationRoot", "toastRoot"].map(id => this.root.querySelector<HTMLElement>(`#${id}`)).filter((element): element is HTMLElement => Boolean(element))
      : [];
    const healthPanel = sameContext && this.root.querySelector<HTMLElement>("[data-health-panel]");
    const physiology = sameContext && this.root.querySelector<HTMLElement>("[data-physiology-panel]");
    const healthHelp = sameContext && this.root.querySelector<HTMLElement>("[data-health-sync-result]");
    this.root.innerHTML = renderShell(this.stateWithHealth(), this.cloudSync.snapshot, this.preview, this.fullDay, this.healthDays.get(state.selectedDate), state);
    this.renderedContext = context;
    effects.forEach(element => this.root.querySelector(`#${element.id}`)?.replaceWith(element));
    if (healthPanel) this.root.querySelector("[data-health-panel]")?.replaceWith(healthPanel);
    else if (!sameContext) void this.refreshHealthPanel();
    if (physiology) this.root.querySelector("[data-physiology-panel]")?.replaceWith(physiology);
    if (healthHelp) this.root.querySelector("[data-health-sync-result]")?.replaceWith(healthHelp);
    this.updateHealthStatus();
    this.syncDayReceipt();
    openExerciseDetails.forEach((habitId) => {
      const details = this.root.querySelector<HTMLDetailsElement>(
        `[data-exercise-details="${CSS.escape(habitId)}"]`,
      );
      if (details) details.open = true;
    });
    this.updateOnlineStatus();
    this.renderPushDeviceStatus();
    if (this.modalHabitId !== null) this.showHabitModal(this.modalHabitId || undefined);
    if (this.exceptionContext) this.showExceptionModal();
    if (this.occurrenceId !== null) this.showOccurrence();
  }

  private editingHealthPasteOrTime(): boolean {
    const active = document.activeElement;
    return this.root.contains(active) && (active instanceof HTMLInputElement && active.type === "time" ||
      active instanceof HTMLTextAreaElement && !!active.closest("[data-health-shortcut-paste]"));
  }

  private flushDeferredRender(afterClick = false): void {
    const active = document.activeElement;
    // A Tab or tap into another field must not lose that new field's focus.
    const editingField = this.root.contains(active) && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement);
    const focusedButton = this.root.contains(active) && active instanceof HTMLButtonElement;
    if (this.renderPending && !editingField && !this.pointerInProgress && (!focusedButton || afterClick)) this.render();
  }

  private refreshCalendar(): void {
    this.store.refreshCalendarDay();
    void this.checkHealthConnection();
    this.updateOperatingClock();
    void this.updateAppBadge();
    if (this.calendarTimer !== null) window.clearTimeout(this.calendarTimer);
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    this.calendarTimer = window.setTimeout(() => this.refreshCalendar(), Math.max(1000, midnight.getTime() - Date.now() + 50));
  }

  private handleClick(event: Event): void {
    const target = event.target as HTMLElement;
    const viewButton = target.closest<HTMLElement>("[data-view]");
    if (viewButton?.dataset.view) {
      this.modalHabitId = null;
      this.exceptionContext = null;
      this.occurrenceId = null;
      this.preview = false;
      this.healthShowPaste = false;
      this.healthShowResult = false;
      ++this.healthClipboardRequest;
      if (viewButton.dataset.view === "today") this.store.openToday();
      else {
        this.store.refreshCalendarDay();
        this.store.setActiveView(viewButton.dataset.view as AppState["activeView"]);
      }
      window.scrollTo({ top: 0, behavior: "auto" });
      return;
    }

    const button = target.closest<HTMLElement>("[data-action]");
    if (!button) return;
    const action = button.dataset.action;

    switch (action) {
      case "toggle-preview":
        this.preview = !this.preview;
        this.fullDay = false;
        this.render();
        window.scrollTo({ top: 0, behavior: "instant" });
        break;
      case "toggle-chart-window":
        this.fullDay = !this.fullDay;
        this.render();
        this.root.querySelector<HTMLButtonElement>('[data-action="toggle-chart-window"]')?.focus({ preventScroll: true });
        break;
      case "health-header":
        if (this.healthConnection) {
          void this.checkHealthConnection(true).then(available => {
            if (!available) this.toast("Could not check Apple Health. Try again when online.");
            else this.toast(this.healthConnection?.lastReceived ? "Apple Health checked" : "Waiting for data from PulsHealth");
          });
        } else if (this.useHealthShortcut()) this.syncHealthShortcut();
        else {
          this.store.setActiveView("settings");
          this.root.querySelector("#apple-health-settings")?.scrollIntoView({ block: "start" });
        }
        break;
      case "pair-health":
        void this.changeHealthPairing("pair");
        break;
      case "disconnect-health":
        if (window.confirm("Disconnect PulsHealth and delete its synced data from your Routine Command account? On-device file imports will remain.")) void this.changeHealthPairing("disconnect");
        break;
      case "toggle-health-shortcut":
        try {
          const enabled = !this.healthShortcutEnabled;
          if (enabled) localStorage.setItem(healthShortcutKey, "enabled");
          else localStorage.removeItem(healthShortcutKey);
          this.healthShortcutEnabled = enabled;
          this.healthMessage = enabled ? "Shortcut sync enabled on this device." : "Shortcut sync disabled.";
          void this.refreshHealthPanel();
        } catch {
          this.toast("Could not save your Shortcut preference on this device.");
        }
        break;
      case "sync-health-shortcut":
        this.syncHealthShortcut();
        break;
      case "run-health-shortcut":
        if (!this.healthShortcutEnabled || this.healthBusy) {
          event.preventDefault();
          break;
        }
        this.healthMessage = "When Shortcuts finishes, switch back here and tap Sync Apple Health or paste the copied result below.";
        const message = this.root.querySelector(".health-message");
        if (message) message.textContent = this.healthMessage;
        break;
      case "jump-checklist": {
        const heading = this.root.querySelector<HTMLElement>("#scheduled-title");
        heading?.scrollIntoView({ block: "start" });
        heading?.focus({ preventScroll: true });
        break;
      }
      case "add-occurrence":
      case "edit-occurrence":
        this.occurrenceId = button.dataset.eventId ?? "";
        this.showOccurrence();
        break;
      case "delete-occurrence":
        if (this.occurrenceId && window.confirm("Delete this timed occurrence?")) {
          const id = this.occurrenceId;
          this.closeModal();
          this.store.removeOccurrence(id);
        }
        break;
      case "select-health-hour":
        if (button.dataset.hour !== undefined) this.selectHealthHour(button.dataset.hour);
        break;
      case "day-receipt":
        if (isDaySecured(this.stateWithHealth(), this.store.snapshot.selectedDate)) this.showDayReceipt();
        break;
      case "dismiss-day-receipt":
        this.dismissDayReceipt();
        break;
      case "review-avoid": {
        const heading = this.root.querySelector<HTMLElement>("#avoidCheckinHeading");
        heading?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
        heading?.focus({ preventScroll: true });
        break;
      }
      case "reset-time": {
        const input = button.closest(".time-control-field")?.querySelector<HTMLInputElement>('input[type="time"]');
        if (input && !input.disabled) {
          input.value = button.dataset.timeDefault ?? "";
          this.saveTimeInput(input);
          input.blur();
        }
        break;
      }
      case "shift-selected-date":
        this.store.setSelectedDate(addDays(this.store.snapshot.selectedDate, Number(button.dataset.amount)));
        break;
      case "selected-date-today":
        this.store.setSelectedDate(todayKey());
        break;
      case "set-boolean":
        if (button.dataset.habitId) {
          const habitId = button.dataset.habitId;
          const localDate = this.store.snapshot.selectedDate;
          const habit = this.store.snapshot.habits.find((item) => item.id === habitId);
          if (!habit) break;
          const before = evaluateHabitDay({
            habit,
            rules: this.store.snapshot.rules,
            logs: this.stateWithHealth().logs,
            exceptions: this.store.snapshot.exceptions,
            localDate,
          });
          const beforeMomentum = momentumSummary(this.stateWithHealth());
          const wasDaySecured = isDaySecured(this.stateWithHealth(), localDate);
          const value = button.dataset.value !== "false";
          const recovery = value && !before.successful && isRecoveryCompletion(this.stateWithHealth(), habitId, localDate);
          this.store.setBooleanLog(habitId, localDate, value);
          const after = evaluateHabitDay({
            habit,
            rules: this.store.snapshot.rules,
            logs: this.stateWithHealth().logs,
            exceptions: this.store.snapshot.exceptions,
            localDate,
          });
          if (value && !before.successful && after.successful) {
            this.celebrateCompletion(habit, recovery, wasDaySecured, beforeMomentum);
          } else if (!value && after.status === "off-target") {
            const kind = after.rule?.direction === "avoid" ? "slip" : "skip";
            const settings = this.store.snapshot.settings.notifications;
            if (localDate === todayKey() && !habit.optional && (kind === "slip" ? settings.slips : settings.skips)) {
              this.showAccountability(buildAccountabilityNotice(this.store.snapshot, kind, localDate, habit));
              void this.cloudSync.dispatchAccountability().catch(() => console.warn("Accountability push will retry on the scheduled check."));
            } else this.toast(kind === "slip" ? "Slip logged" : "Skip recorded");
          } else {
            this.toast("Entry cleared");
          }
        }
        break;
      case "set-checkin":
        if (button.dataset.metric && button.dataset.value) {
          this.store.setCheckinMetric(
            this.store.snapshot.selectedDate,
            button.dataset.metric as "mood" | "productivity" | "energy",
            Number(button.dataset.value),
          );
        }
        break;
      case "review-mode":
        this.store.setReviewMode(button.dataset.mode === "month" ? "month" : "week");
        break;
      case "shift-review": {
        const amount = Number(button.dataset.amount);
        const days = this.store.snapshot.reviewMode === "week" ? amount * 7 : 0;
        if (days) {
          this.store.setReviewAnchor(addDays(this.store.snapshot.reviewAnchor, days));
        } else {
          const date = new Date(`${this.store.snapshot.reviewAnchor}T12:00:00`);
          date.setMonth(date.getMonth() + amount);
          this.store.setReviewAnchor(toLocalKey(date));
        }
        break;
      }
      case "review-today":
        this.store.setReviewAnchor(todayKey());
        break;
      case "open-date":
        if (button.dataset.date) {
          this.store.setSelectedDate(button.dataset.date);
          this.store.setActiveView("today");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
        break;
      case "add-habit":
        this.openHabitModal();
        break;
      case "day-exception": {
        const state = this.store.snapshot;
        const habitId = button.dataset.habitId ?? state.habits.find((habit) => !habit.archivedAt)?.id;
        if (habitId) {
          this.modalHabitId = null;
          this.exceptionContext = { habitId, localDate: state.selectedDate };
          this.showExceptionModal();
        }
        break;
      }
      case "edit-habit":
        this.openHabitModal(button.dataset.habitId);
        break;
      case "archive-habit":
        if (button.dataset.habitId) {
          this.store.setHabitArchived(button.dataset.habitId, true);
          this.toast("Habit archived — history preserved");
        }
        break;
      case "restore-habit":
        if (button.dataset.habitId) {
          this.store.setHabitArchived(button.dataset.habitId, false);
          this.toast("Habit restored");
        }
        break;
      case "delete-habit":
        if (
          button.dataset.habitId &&
          window.confirm("Permanently delete this habit and all of its history? This cannot be undone.")
        ) {
          this.store.deleteHabit(button.dataset.habitId);
          this.toast("Habit permanently deleted");
        }
        break;
      case "close-modal":
        this.closeModal();
        break;
      case "all-weekdays":
        this.setModalWeekdays([1, 2, 3, 4, 5]);
        break;
      case "every-day":
        this.setModalWeekdays([0, 1, 2, 3, 4, 5, 6]);
        break;
      case "export-data":
        this.exportData();
        break;
      case "import-data":
        this.root.querySelector<HTMLInputElement>("#importFile")?.click();
        break;
      case "import-health":
        this.root.querySelector<HTMLInputElement>("#appleHealthFile")?.click();
        break;
      case "restore-health":
        this.root.querySelector<HTMLInputElement>("#healthBackupFile")?.click();
        break;
      case "export-health":
        void this.runHealthAction("Preparing health backup…", async () => {
          const samples = await exportHealthSamples();
          this.downloadBackup({ format: "routine-command-health", version: 1, samples }, "routine-command-health");
          return "Health backup downloaded.";
        });
        break;
      case "clear-health":
        if (!this.healthBusy && window.confirm("Delete all Apple Health samples stored in this browser?")) {
          void this.runHealthAction("Deleting health history…", async () => {
            await clearHealthSamples();
            this.healthDays.clear();
            return "Local health history deleted.";
          });
        }
        break;
      case "week-start":
        this.store.updateSettings({ weekStartsOn: button.dataset.value === "0" ? 0 : 1 });
        break;
      case "enable-app-badge":
        void this.enableAppBadge();
        break;
      case "enable-push":
        void this.runPushAction(() => enablePushNotifications(this.store, this.cloudSync), "Push enabled. Send a test to check your phone.");
        break;
      case "test-push":
        void this.runPushAction(() => sendTestPush(this.cloudSync), "Test notification sent");
        break;
      case "disable-push":
        this.store.updateSettings({ notifications: { ...this.store.snapshot.settings.notifications, enabled: false } });
        void this.runPushAction(() => removeDevicePush(this.cloudSync), "Push notifications turned off");
        break;
      case "close-accountability":
        this.root.querySelector(".accountability-alert")?.remove();
        break;
      case "disable-app-badge":
        this.store.updateSettings({ appBadgeEnabled: false });
        void this.clearAppBadge();
        this.toast("Home Screen count disabled");
        break;
      case "reset-data":
        if (window.confirm("Erase local habit history and Daily Signals, and restore the example habits?")) {
          void this.store.reset().then(() => this.toast("Routine Command reset"));
        }
        break;
      case "sign-out":
        void removeDevicePush(this.cloudSync).catch(() => {}).then(() => this.cloudSync.signOut()).then(() => {
          this.toast("Signed out");
          void this.updatePushDeviceStatus();
        });
        break;
      case "sync-now":
        void this.cloudSync.syncNow().then(() => this.toast("Sync checked"));
        break;
      case "refresh-app":
        void this.refreshApp();
        break;
    }
  }

  private handlePullStart(event: TouchEvent): void {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (
      this.isRefreshing ||
      window.scrollY > 0 ||
      event.touches.length !== 1 ||
      target?.closest(".modal-card, .day-secured-celebration, .day-secured-backdrop, input, textarea, select")
    ) {
      this.pullStartY = null;
      return;
    }
    this.pullStartY = event.touches[0]?.clientY ?? null;
    this.pullDistance = 0;
  }

  private handlePullMove(event: TouchEvent): void {
    if (this.pullStartY === null || event.touches.length !== 1) return;
    const delta = (event.touches[0]?.clientY ?? this.pullStartY) - this.pullStartY;
    if (delta <= 0) {
      this.updatePullIndicator(0);
      return;
    }
    this.pullDistance = Math.min(92, delta * 0.48);
    this.updatePullIndicator(this.pullDistance);
  }

  private handlePullEnd(): void {
    if (this.pullStartY === null) return;
    const shouldRefresh = this.pullDistance >= 64;
    this.pullStartY = null;
    if (shouldRefresh) {
      void this.refreshApp();
    } else {
      this.pullDistance = 0;
      this.updatePullIndicator(0);
    }
  }

  private cancelPullRefresh(): void {
    this.pullStartY = null;
    this.pullDistance = 0;
    this.updatePullIndicator(0);
  }

  private updatePullIndicator(distance: number, refreshing = false): void {
    const indicator = this.root.querySelector<HTMLElement>("#pullRefresh");
    if (!indicator) return;
    const ready = distance >= 64;
    indicator.style.setProperty("--pull-distance", `${distance}px`);
    indicator.classList.toggle("is-pulling", distance > 0 || refreshing);
    indicator.classList.toggle("is-ready", ready && !refreshing);
    indicator.classList.toggle("is-refreshing", refreshing);
    indicator.setAttribute("aria-hidden", distance > 0 || refreshing ? "false" : "true");
    const label = indicator.querySelector("strong");
    if (label) label.textContent = refreshing ? "Refreshing…" : ready ? "Release to refresh" : "Pull to refresh";
  }

  private async refreshApp(): Promise<void> {
    if (this.isRefreshing) return;
    this.isRefreshing = true;
    this.pullDistance = 70;
    this.updatePullIndicator(this.pullDistance, true);
    try {
      if ("serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.update()));
      }
    } catch (error) {
      console.warn("Could not check for an app update before refreshing.", error);
    } finally {
      window.setTimeout(() => window.location.reload(), 300);
    }
  }

  private handleChange(event: Event): void {
    const input = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (input.matches("[data-health-hour]")) {
      this.selectHealthHour(input.value);
      return;
    }
    if (input instanceof HTMLInputElement && input.type === "time") {
      this.saveTimeInput(input);
      return;
    }
    if (input.matches("[data-notification-setting]")) {
      const key = input.getAttribute("data-notification-setting") as keyof NotificationSettings;
      const current = this.store.snapshot.settings.notifications;
      if (["eveningTime", "trendTime", "quietStart", "quietEnd"].includes(key) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.value)) {
        this.toast("Choose a valid time");
        return;
      }
      const value = input instanceof HTMLInputElement && input.type === "checkbox" ? input.checked : input.value;
      this.store.updateSettings({ notifications: { ...current, [key]: value } });
      return;
    }
    if (input.closest("#exceptionForm")) {
      const form = input.closest<HTMLFormElement>("#exceptionForm")!;
      if (input.name === "habitId" || input.name === "localDate") {
        const data = new FormData(form);
        const habitId = String(data.get("habitId"));
        const localDate = String(data.get("localDate"));
        this.exceptionContext = { habitId, localDate };
        const existing = this.store.snapshot.exceptions.find((item) => item.habitId === habitId && item.localDate === localDate);
        form.querySelector<HTMLSelectElement>('[name="applicable"]')!.value = existing ? existing.applicable ? "require" : "exempt" : "normal";
        form.querySelector<HTMLInputElement>('[name="reason"]')!.value = existing?.reason ?? "";
        form.querySelector<HTMLInputElement>('[name="swap"]')!.checked = false;
        form.querySelector<HTMLInputElement>('[name="swapDate"]')!.value = "";
        form.querySelector<HTMLElement>("#exceptionSchedule")!.textContent = exceptionScheduleText(this.store.snapshot, habitId, localDate);
      }
      this.syncExceptionSwap();
      return;
    }
    if (input.matches("[data-numeric-log]")) {
      const habitId = input.getAttribute("data-numeric-log");
      if (habitId) {
        const localDate = this.store.snapshot.selectedDate;
        const habit = this.store.snapshot.habits.find((item) => item.id === habitId);
        const value = input.value.trim() === "" ? null : Number(input.value);
        if (!habit) return;
        const before = evaluateHabitDay({
          habit,
          rules: this.store.snapshot.rules,
          logs: this.stateWithHealth().logs,
          exceptions: this.store.snapshot.exceptions,
          localDate,
        });
        const beforeMomentum = momentumSummary(this.stateWithHealth());
        const wasDaySecured = isDaySecured(this.stateWithHealth(), localDate);
        const recovery = value !== null && !before.successful && isRecoveryCompletion(this.stateWithHealth(), habitId, localDate);
        this.store.setNumericLog(habitId, localDate, value);
        const after = evaluateHabitDay({
          habit,
          rules: this.store.snapshot.rules,
          logs: this.stateWithHealth().logs,
          exceptions: this.store.snapshot.exceptions,
          localDate,
        });
        if (!before.successful && after.successful) {
          this.celebrateCompletion(habit, recovery, wasDaySecured, beforeMomentum);
        } else {
          this.toast(value === null ? "Entry cleared" : after.status === "off-target" ? "Saved — target not met yet" : "Value saved");
        }
      }
      return;
    }
    if (input.matches("[data-exercise-detail]")) {
      const habitId = input.getAttribute("data-habit-id");
      const field = input.getAttribute("data-exercise-detail") as keyof ExerciseDetails | null;
      if (habitId && field) {
        const value =
          field === "durationMinutes" || field === "caloriesBurned"
            ? numberOrNull(input.value)
            : field === "timeOfDay"
              ? input.value || null
              : input.value;
        this.store.setExerciseDetail(habitId, this.store.snapshot.selectedDate, field, value);
      }
      return;
    }
    if (input.matches("[data-checkin-note]")) {
      this.store.setCheckinNote(this.store.snapshot.selectedDate, input.value.trim());
      return;
    }
    if (input.matches("[data-checkin-calories]")) {
      this.store.setCheckinCalories(
        this.store.snapshot.selectedDate,
        numberOrNull(input.value),
      );
      return;
    }
    if (input.matches("[data-signal-target]")) {
      const target = input.getAttribute("data-signal-target");
      const current = this.store.snapshot.settings.signalTargets;
      if (target === "caloriesMax") {
        this.store.updateSettings({
          signalTargets: { ...current, caloriesMax: numberOrNull(input.value) },
        });
      } else if (target === "wakeTimeLatest" || target === "bedTimeLatest") {
        this.store.updateSettings({
          signalTargets: { ...current, [target]: input.value || null },
        });
      }
      return;
    }
    if (input.matches("[data-setting]")) {
      const setting = input.getAttribute("data-setting");
      if (setting === "showEnergy") {
        this.store.updateSettings({ [setting]: (input as HTMLInputElement).checked });
      } else if (setting === "personalReward") {
        this.store.updateSettings({ personalReward: input.value.trim().slice(0, 80) });
      } else if (setting === "rewardTarget") {
        const rewardTarget = Number(input.value);
        if ([0.7, 0.8, 0.9, 1].includes(rewardTarget)) {
          this.store.updateSettings({ rewardTarget });
        }
      }
      return;
    }
    if (input.id === "importFile" && input instanceof HTMLInputElement) {
      const file = input.files?.[0];
      if (file) void this.importData(file);
      return;
    }
    if (input instanceof HTMLInputElement && (input.id === "appleHealthFile" || input.id === "healthBackupFile")) {
      const file = input.files?.[0];
      input.value = "";
      if (file) this.importHealthFile(file, input.id === "healthBackupFile");
      return;
    }
    if (input.name === "inputType") this.syncHabitFormType(input.value as InputType);
  }

  private saveTimeInput(input: HTMLInputElement): void {
    // Empty with badInput means a partially typed time, not an intentional clear.
    if (input.validity.badInput || (input.value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.value))) return;
    const state = this.store.snapshot;
    const value = input.value || null;
    // A picker opened before midnight still belongs to the day it was opened on.
    const localDate = input.dataset.timeDate ?? state.selectedDate;
    const checkinField = input.dataset.checkinTime;
    if (checkinField === "wakeTime" || checkinField === "bedTime") {
      const current = state.checkins.find((item) => item.localDate === localDate)?.[checkinField] ?? null;
      if (current === null && value === input.dataset.healthValue) return;
      if (current !== value) this.store.setCheckinTime(localDate, checkinField, value);
      // Update the status only; the input and its native picker remain intact.
      const reading = input.closest(".signal-entry-card")?.querySelector<HTMLElement>(".signal-reading-status");
      const target = checkinField === "wakeTime" ? state.settings.signalTargets.wakeTimeLatest : state.settings.signalTargets.bedTimeLatest;
      const status = timeSignalStatus(checkinField, value, target);
      if (reading) { reading.className = `signal-reading-status ${status.tone}`; reading.textContent = status.label; }
    } else if (input.dataset.exerciseDetail === "timeOfDay" && input.dataset.habitId) {
      const habitId = input.dataset.habitId;
      const current = state.logs.find((item) => item.habitId === habitId && item.localDate === localDate)?.exerciseDetails?.timeOfDay ?? null;
      if (current !== value) this.store.setExerciseDetail(habitId, localDate, "timeOfDay", value);
    } else if (input.dataset.signalTarget === "wakeTimeLatest" || input.dataset.signalTarget === "bedTimeLatest") {
      const field = input.dataset.signalTarget;
      const current = state.settings.signalTargets;
      if (current[field] !== value) this.store.updateSettings({ signalTargets: { ...current, [field]: value } });
    } else if (["eveningTime", "trendTime", "quietStart", "quietEnd"].includes(input.dataset.notificationSetting ?? "")) {
      const field = input.dataset.notificationSetting as "eveningTime" | "trendTime" | "quietStart" | "quietEnd";
      const next = value ?? defaultNotifications[field];
      if (!value) input.value = next;
      const current = state.settings.notifications;
      if (current[field] !== next) this.store.updateSettings({ notifications: { ...current, [field]: next } });
    }
  }

  private handleSubmit(event: SubmitEvent): void {
    const form = event.target as HTMLFormElement;
    if (form.matches("[data-health-shortcut-paste]")) {
      event.preventDefault();
      const transfer = String(new FormData(form).get("transfer") ?? "");
      if (this.healthShortcutEnabled) void this.runHealthAction("Importing Shortcut result…", () => this.importHealthShortcutTransfer(transfer, true));
      return;
    }
    if (form.matches("#exceptionForm")) {
      event.preventDefault();
      const data = new FormData(form);
      const habitId = String(data.get("habitId") ?? "");
      const localDate = String(data.get("localDate") ?? "");
      const mode = String(data.get("applicable") ?? "normal");
      const applicable = mode === "normal" ? null : mode === "require";
      const reason = String(data.get("reason") ?? "");
      const changes = [{ localDate, applicable, reason }];
      if (applicable !== null && data.get("swap") === "on") {
        const swapDate = String(data.get("swapDate") ?? "");
        const habit = this.store.snapshot.habits.find((item) => item.id === habitId);
        const otherDay = habit ? evaluateHabitDay({ ...this.stateWithHealth(), habit, localDate: swapDate }) : null;
        if (!swapDate || swapDate === localDate || !otherDay?.rule || otherDay.applicable !== applicable) {
          this.toast(applicable ? "Choose another scheduled day to exempt" : "Choose another allowed / rest day to apply the habit");
          return;
        }
        changes.push({ localDate: swapDate, applicable: !applicable, reason });
      }
      const context = this.exceptionContext;
      this.exceptionContext = null;
      if (!this.store.setHabitDayExceptions(habitId, changes)) {
        this.exceptionContext = context;
        this.toast("Choose a valid date while this habit is active");
        return;
      }
      this.toast(changes.length === 2 ? "Days swapped — regular schedule preserved" : applicable === null ? "Normal schedule restored" : "Day exception saved");
      return;
    }
    if (form.matches("#syncForm")) {
      event.preventDefault();
      const email = String(new FormData(form).get("email") ?? "").trim();
      if (!email) {
        this.toast("Enter your email address");
        return;
      }
      void this.cloudSync
        .sendSignInLink(email)
        .then((sent) => this.toast(sent ? "Sign-in email sent" : "Email could not be sent"));
      return;
    }
    if (form.matches("#syncCodeForm")) {
      event.preventDefault();
      const data = new FormData(form);
      const email = String(data.get("email") ?? "").trim();
      const code = String(data.get("code") ?? "").trim();
      if (!email || !code) {
        this.toast("Enter your email and sign-in code");
        return;
      }
      void this.cloudSync
        .verifyCode(email, code)
        .then((verified) => this.toast(verified ? "Signed in and synced" : "Code could not be verified"));
      return;
    }
    if (form.matches("#occurrenceForm")) {
      event.preventDefault();
      const data = new FormData(form);
      const id = this.occurrenceId || undefined;
      const when = String(data.get("when") ?? "");
      const previous = this.store.snapshot.occurrences?.find(item => item.id === id);
      const original = previous ? new Date(previous.occurredAt) : null;
      const time = original && localTimestamp(original) === when ? original : new Date(when);
      this.occurrenceId = null;
      if (!this.store.saveOccurrence(String(data.get("habitId") ?? ""), time, Number(data.get("intensity")), numberOrNull(data.get("duration")), id)) {
        this.occurrenceId = id ?? "";
        this.toast("Choose a valid time and intensity.");
        return;
      }
      this.closeModal();
      this.toast("Occurrence saved");
      return;
    }
    if (form.matches("#healthExportForm")) {
      event.preventDefault();
      const data = new FormData(form);
      const from = String(data.get("from"));
      const through = String(data.get("through"));
      const format = (event.submitter as HTMLButtonElement | null)?.value;
      void this.runHealthAction("Preparing export…", async () => {
        if (from > through) return "Choose a valid date range.";
        const samples = await exportHealthSamples(from, through);
        if (!samples.length) return "No health records in this date range.";
        if (format === "csv") {
          const cell = (value: string) => `"${value.replace(/^[\s]*[=+\-@]/, match => "'" + match).replace(/"/g, '""')}"`;
          const rows = samples.map(sample => [sample.attributes.type ?? "", sample.attributes.startDate ?? "", sample.attributes.endDate ?? "",
            sample.attributes.value ?? "", sample.attributes.unit ?? "", sample.attributes.sourceName ?? "",
            JSON.stringify(sample.attributes), JSON.stringify(sample.metadata), JSON.stringify(sample.workoutDetails ?? []), sample.importedAt].map(cell).join(","));
          this.downloadFile(["type,start,end,value,unit,source,attributes,metadata,workout_details,imported_at", ...rows].join("\r\n"), "routine-command-health.csv", "text/csv");
        } else this.downloadBackup({ format: "routine-command-health", version: 1, samples }, "routine-command-health");
        return `Exported ${samples.length} health samples.`;
      });
      return;
    }
    if (!form.matches("#habitForm")) return;
    event.preventDefault();
    const data = new FormData(form);
    const weekdays = data.getAll("weekdays").map(Number);
    const inputType = data.get("inputType") === "number" ? "number" : "boolean";
    const comparator = String(data.get("comparator") ?? "gte") as Comparator;
    const minimum = numberOrNull(data.get("targetMin"));
    const maximum = numberOrNull(data.get("targetMax"));
    const name = String(data.get("name") ?? "").trim();
    const startDate = String(data.get("startDate") ?? "").trim();
    const curve = this.readCurve(data);
    if (!validCurve(curve)) {
      this.toast("Adjust the curve so the delayed peak is 40 points or less.");
      return;
    }

    if (!name) {
      this.toast("Give the habit a name");
      return;
    }
    if (!weekdays.length) {
      this.toast("Choose at least one scheduled day");
      return;
    }
    if (inputType === "number" && !isTargetValid(comparator, minimum, maximum)) {
      this.toast("Add the target value needed for this rule");
      return;
    }
    if (startDate && (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || startDate < todayKey())) {
      this.toast("Choose today or a future start date");
      return;
    }

    const draft: HabitDraft = {
      id: this.modalHabitId || undefined,
      startDate: startDate || null,
      name,
      inputType,
      unit: String(data.get("unit") ?? ""),
      icon: String(data.get("icon") ?? "target"),
      color: String(data.get("color") ?? HABIT_COLORS[0]),
      optional: data.get("optional") === "on",
      direction: data.get("direction") === "avoid" ? "avoid" : "build",
      weekdays,
      comparator,
      targetMin: minimum,
      targetMax: maximum,
      curve,
    };
    this.modalHabitId = null;
    this.store.upsertHabit(draft);
    this.toast(
      startDate > todayKey()
        ? `Habit scheduled for ${formatShortDate(startDate)}`
        : draft.id
          ? "Habit updated from today forward"
          : "Habit added",
    );
  }

  private openHabitModal(habitId?: string): void {
    this.exceptionContext = null;
    this.modalHabitId = habitId ?? "";
    this.showHabitModal(habitId);
  }

  private closeModal(): void {
    this.modalHabitId = null;
    this.exceptionContext = null;
    this.occurrenceId = null;
    const root = this.root.querySelector<HTMLElement>("#modalRoot");
    if (root) root.innerHTML = "";
  }

  private showOccurrence(): void {
    const root = this.root.querySelector<HTMLElement>("#modalRoot");
    if (!root) return;
    const state = this.store.snapshot;
    const occurrence = state.occurrences?.find(item => item.id === this.occurrenceId);
    if (this.occurrenceId && !occurrence) return;
    root.innerHTML = renderOccurrenceEditor(state, occurrence);
    queueMicrotask(() => root.querySelector<HTMLElement>('select, input')?.focus());
  }

  private readCurve(data: FormData): CurveParameters {
    return Object.fromEntries(curveFields.map(({ key }) => [key, numberOrNull(data.get(key))])) as unknown as CurveParameters;
  }

  private updateCurvePreview(): void {
    const form = this.root.querySelector<HTMLFormElement>("#habitForm");
    const target = form?.querySelector<HTMLElement>("[data-curve-preview]");
    if (!form || !target) return;
    const data = new FormData(form);
    const curve = this.readCurve(data);
    target.innerHTML = validCurve(curve)
      ? renderCurvePreview(curve, data.get("direction") === "avoid" ? "avoid" : "build")
      : '<p class="field-hint">Choose valid settings with a delayed peak at or below 40 points.</p>';
  }

  private showExceptionModal(): void {
    const root = this.root.querySelector<HTMLElement>("#modalRoot");
    if (!root || !this.exceptionContext) return;
    root.innerHTML = renderExceptionModal(this.store.snapshot, this.exceptionContext.habitId, this.exceptionContext.localDate);
    queueMicrotask(() => root.querySelector<HTMLSelectElement>('[name="applicable"]')?.focus());
  }

  private syncExceptionSwap(): void {
    const form = this.root.querySelector<HTMLFormElement>("#exceptionForm");
    if (!form) return;
    const normal = form.querySelector<HTMLSelectElement>('[name="applicable"]')!.value === "normal";
    const checkbox = form.querySelector<HTMLInputElement>('[name="swap"]')!;
    const date = form.querySelector<HTMLInputElement>('[name="swapDate"]')!;
    form.querySelector<HTMLElement>(".exception-swap")!.hidden = normal;
    if (normal) checkbox.checked = false;
    form.querySelector<HTMLElement>(".exception-swap-date")!.hidden = !checkbox.checked;
    date.required = checkbox.checked;
    date.disabled = !checkbox.checked;
  }

  private showHabitModal(habitId?: string): void {
    const state = this.store.snapshot;
    const habit = habitId ? state.habits.find((item) => item.id === habitId) : undefined;
    const activeRule = habit ? ruleForDate(state.rules, habit.id, todayKey()) : null;
    const upcomingRule = habit
      ? state.rules
          .filter((item) => item.habitId === habit.id && item.effectiveFrom > todayKey())
          .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0]
      : undefined;
    const rule = activeRule ?? upcomingRule ?? null;
    const startDate = !activeRule && upcomingRule ? upcomingRule.effectiveFrom : "";
    const inputType = rule?.inputType ?? habit?.inputType ?? "boolean";
    const direction: HabitDirection = rule?.direction ?? habit?.direction ?? "build";
    const unit = rule?.unit ?? habit?.unit ?? "";
    const weekdays = rule?.weekdays ?? [0, 1, 2, 3, 4, 5, 6];
    const root = this.root.querySelector<HTMLElement>("#modalRoot");
    if (!root) return;
    root.innerHTML = `
      <div class="modal-backdrop" data-action="close-modal"></div>
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="habitModalTitle">
        <header><div><p class="eyebrow">${habit ? "Edit habit" : "New habit"}</p><h2 id="habitModalTitle">${habit ? escapeHtml(habit.name) : "Build a repeatable cue"}</h2></div><button class="icon-button" data-action="close-modal" aria-label="Close">${icon("close", 20)}</button></header>
        <form id="habitForm">
          <label class="field"><span>Name</span><input name="name" value="${escapeHtml(habit?.name ?? "")}" placeholder="e.g. Read" maxlength="50" autofocus required /></label>
          <fieldset class="form-group"><legend>What kind of goal is it?</legend><div class="choice-cards direction-choices"><label><input type="radio" name="direction" value="build" ${direction === "build" ? "checked" : ""}/><span>${icon("plus", 20)}<strong>Build</strong><small>Do something helpful</small></span></label><label><input type="radio" name="direction" value="avoid" ${direction === "avoid" ? "checked" : ""}/><span>${icon("target", 20)}<strong>Avoid</strong><small>Stay clear of something</small></span></label></div></fieldset>
          <fieldset class="form-group"><legend>How will you record it?</legend><div class="choice-cards"><label><input type="radio" name="inputType" value="boolean" ${inputType === "boolean" ? "checked" : ""}/><span>${icon("check", 20)}<strong>Yes / no</strong><small>One tap to complete</small></span></label><label><input type="radio" name="inputType" value="number" ${inputType === "number" ? "checked" : ""}/><span><b>#</b><strong>Number</strong><small>Minutes, pages, count</small></span></label></div></fieldset>
          <div class="numeric-fields" ${inputType === "boolean" ? "hidden" : ""}>
            <label class="field"><span>Unit</span><input name="unit" value="${escapeHtml(unit)}" placeholder="min, pages, steps" maxlength="16" /></label>
            <label class="field"><span>Success means</span><select name="comparator"><option value="gte" ${rule?.comparator === "gte" ? "selected" : ""}>At least</option><option value="lte" ${rule?.comparator === "lte" ? "selected" : ""}>At most</option><option value="between" ${rule?.comparator === "between" ? "selected" : ""}>Between</option><option value="exact" ${rule?.comparator === "exact" ? "selected" : ""}>Exactly</option></select></label>
            <div class="target-fields"><label class="field"><span>Minimum / target</span><input type="number" step="any" min="0" name="targetMin" value="${rule?.targetMin ?? ""}" placeholder="15" /></label><label class="field"><span>Maximum</span><input type="number" step="any" min="0" name="targetMax" value="${rule?.targetMax ?? ""}" placeholder="2200" /></label></div>
          </div>
          <fieldset class="form-group"><div class="legend-row"><legend>Scheduled days</legend><span><button type="button" data-action="all-weekdays">Weekdays</button><button type="button" data-action="every-day">Every day</button></span></div><div class="weekday-picker">${[0, 1, 2, 3, 4, 5, 6].map((day) => `<label><input type="checkbox" name="weekdays" value="${day}" ${weekdays.includes(day) ? "checked" : ""}/><span>${dayName(day, "narrow")}</span></label>`).join("")}</div></fieldset>
          <label class="field"><span>Start / resume date <small>Optional</small></span><input type="date" name="startDate" min="${todayKey()}" value="${startDate}"/><small class="field-hint">${activeRule ? "Choose a future date to pause this habit until then. Leave blank to keep it active." : "Leave blank to begin today."}</small></label>
          <label class="optional-toggle" style="--habit-preview:${habit?.color ?? HABIT_COLORS[0]}"><span><strong>Optional habit</strong><small>Track it without lowering adherence when it is missed.</small></span><input type="checkbox" name="optional" ${habit?.optional ? "checked" : ""}/><i></i></label>
          ${renderCurveEditor((habit?.curve ?? provisionalCurve).parameters, direction, !habit?.curve || habit.curve.id === provisionalCurve.id)}
          <fieldset class="form-group"><legend>Style</legend><div class="style-picker"><div class="color-picker">${HABIT_COLORS.map((color) => `<label style="--choice:${color}" title="${HABIT_COLOR_NAMES[color]}"><input type="radio" name="color" value="${color}" aria-label="${HABIT_COLOR_NAMES[color]}" ${color === (habit?.color ?? HABIT_COLORS[0]) ? "checked" : ""}/><span></span></label>`).join("")}</div><div class="icon-picker">${HABIT_ICONS.map((item) => `<label title="${HABIT_ICON_NAMES[item]}"><input type="radio" name="icon" value="${item}" aria-label="${HABIT_ICON_NAMES[item]}" ${item === (habit?.icon ?? "target") ? "checked" : ""}/><span>${icon(item, 19)}</span></label>`).join("")}</div></div></fieldset>
          ${habit ? '<p class="version-note">Earlier records keep their original rules. A future start date pauses this habit until that day.</p>' : ""}
          <footer><button type="button" class="secondary-button" data-action="close-modal">Cancel</button><button type="submit" class="primary-button">${habit ? "Save changes" : "Add habit"}</button></footer>
        </form>
      </section>
    `;
    queueMicrotask(() => root.querySelector<HTMLInputElement>('input[name="name"]')?.focus());
  }

  private syncHabitFormType(inputType: InputType): void {
    const numericFields = this.root.querySelector<HTMLElement>(".numeric-fields");
    if (numericFields) numericFields.hidden = inputType === "boolean";
  }

  private setModalWeekdays(days: number[]): void {
    this.root.querySelectorAll<HTMLInputElement>('input[name="weekdays"]').forEach((input) => {
      input.checked = days.includes(Number(input.value));
    });
  }

  private exportData(): void {
    this.downloadBackup(this.store.snapshot, "routine-command-backup");
    this.toast("Backup downloaded");
  }

  private downloadBackup(data: unknown, filename: string): void {
    this.downloadFile(JSON.stringify(data, null, 2), `${filename}-${todayKey()}.json`, "application/json");
  }

  private downloadFile(payload: string, filename: string, type: string): void {
    const blob = new Blob([payload], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  private async importData(file: File): Promise<void> {
    try {
      const data = JSON.parse(await file.text()) as unknown;
      if (!window.confirm("Replace local habits, Daily Signals, and settings with this backup?")) return;
      if (!this.store.importState(data)) throw new Error("Invalid Routine Command backup");
      this.toast("Backup imported");
    } catch {
      this.toast("That file is not a valid Routine Command backup");
    }
  }

  private async refreshHealthPanel(): Promise<void> {
    const panel = this.root.querySelector<HTMLElement>("[data-health-panel]");
    const request = ++this.healthPanelRequest;
    const state = this.store.snapshot;
    const context = this.renderedContext;
    if (this.preview || state.activeView === "habits") return;
    const date = state.activeView === "today" ? state.selectedDate : null;
    const today = todayKey();
    let first = date;
    let last = date;
    if (date === today || state.activeView === "trends") {
      first = addDays(today, state.activeView === "trends" ? -29 : -6);
      last = today;
    } else if (state.activeView === "review") {
      const { reviewAnchor, reviewMode, settings: { weekStartsOn } } = state;
      first = reviewMode === "week" ? startOfWeek(reviewAnchor, weekStartsOn) : startOfMonth(reviewAnchor);
      last = reviewMode === "week" ? endOfWeek(reviewAnchor, weekStartsOn) : endOfMonth(reviewAnchor);
    }
    try {
      const { lastImport, lastSource, samples: local } = await loadHealthDay(first, last);
      let samples = local;
      const received = this.healthConnection?.lastReceived;
      if (received && first && last) {
        const key = JSON.stringify([this.healthCloudUser, received, first, last]);
        try {
          if (this.healthCloudCache?.key !== key) {
            const cloud = await this.cloudSync.healthReadings(first, last, received);
            if (context !== this.renderedContext || request !== this.healthPanelRequest) return;
            this.healthCloudCache = { key, samples: cloud };
          }
          samples = combineHealthReadings(local, this.healthCloudCache.samples);
        } catch { /* Local imports remain usable if sync is offline. */ }
      }
      if (context !== this.renderedContext || request !== this.healthPanelRequest) return;
      if (date) {
        const now = Date.now();
        if (panel) panel.innerHTML = renderHealthDay(samples, date, now, this.fullDay);
        const physiology = this.root.querySelector<HTMLElement>("[data-physiology-panel]");
        if (physiology) physiology.innerHTML = renderPhysiology(samples, date, now);
      } else if (panel) {
        const draft = panel.querySelector<HTMLTextAreaElement>("[data-health-shortcut-paste] textarea")?.value ?? "";
        panel.innerHTML = renderHealthSettings(lastImport, this.healthBusy, this.healthMessage, this.healthShortcutEnabled);
        this.updateHealthPairing();
        const input = panel.querySelector<HTMLTextAreaElement>("[data-health-shortcut-paste] textarea");
        if (input) {
          input.value = draft;
          this.updateShortcutCaloriePreview(input);
        }
      }
      if (first && last) {
        const dates = dateRange(first, last);
        let changed = false;
        if (samples.length) {
          const now = Date.now();
          for (const day of dates) this.healthDays.set(day, summarizeHealthDay(samples, day, now));
          changed = true;
        } else {
          for (const day of dates) if (this.healthDays.delete(day)) changed = true;
        }
        if (changed) {
          this.render();
          if (dates.includes(today)) void this.updateAppBadge();
        }
      }
      this.healthLastImport = lastImport;
      this.healthLastSource = lastSource;
      this.updateHealthStatus();
    } catch {
      if (!date && panel?.isConnected && request === this.healthPanelRequest) {
        panel.innerHTML = '<h2>Apple Health</h2><p class="settings-note">Local health storage is unavailable in this browser.</p>';
      }
    }
  }

  private stateWithHealth(): AppState {
    return withHealthCheckins(this.store.snapshot, this.healthDays);
  }

  private useHealthShortcut(): boolean {
    return this.healthShortcutEnabled && (!this.healthLastImport || this.healthLastSource === "shortcut");
  }

  private updateHealthPairing(): void {
    const slot = this.root.querySelector<HTMLElement>("[data-health-connection-slot]");
    if (!slot) return;
    const wasOpen = slot.querySelector<HTMLDetailsElement>("details")?.open;
    slot.innerHTML = renderHealthConnection({ signedIn: Boolean(this.healthCloudUser), paired: Boolean(this.healthConnection),
      received: this.healthConnection?.lastReceived ?? null, link: this.healthPairLink, message: this.healthPairMessage, busy: this.healthPairBusy });
    if (wasOpen) slot.querySelector("details")!.open = true;
  }

  private checkHealthConnection(force = false): Promise<boolean> {
    const user = this.cloudSync.signedInUser;
    const changedUser = user !== this.healthCloudUser;
    if (changedUser) {
      this.healthCloudUser = user;
      this.healthConnection = null;
      this.healthPairLink = null;
      this.healthPairMessage = "";
      this.healthCloudCache = null;
      this.healthCloudChecked = 0;
      this.healthCloudPending = null;
      this.healthDays.clear();
      if (this.store.snapshot.activeView === "today") {
        const date = this.store.snapshot.selectedDate;
        const now = Date.now();
        const panel = this.root.querySelector<HTMLElement>("[data-health-panel]");
        const physiology = this.root.querySelector<HTMLElement>("[data-physiology-panel]");
        if (panel) panel.innerHTML = renderHealthDay([], date, now, this.fullDay);
        if (physiology) physiology.innerHTML = renderPhysiology([], date, now);
      }
      this.updateHealthPairing();
      this.render();
      void this.refreshHealthPanel();
    }
    if (!user || !navigator.onLine) return Promise.resolve(false);
    if (this.healthCloudPending) return this.healthCloudPending;
    if (!force && Date.now() - this.healthCloudChecked < 20_000) return Promise.resolve(true);
    this.healthCloudPending = (async () => {
      try {
        const state = await this.cloudSync.healthConnection();
        if (user !== this.healthCloudUser) return false;
        const changed = Boolean(state) !== Boolean(this.healthConnection) || state?.lastReceived !== this.healthConnection?.lastReceived;
        this.healthConnection = state;
        this.healthCloudChecked = Date.now();
        this.updateHealthPairing();
        this.updateHealthStatus();
        if (changed || force) {
          this.healthCloudCache = null;
          this.healthDays.clear();
          await this.refreshHealthPanel();
          // A disconnected account can have no file samples to trigger a render.
          this.render();
        }
        return true;
      } catch { return false; }
      finally { if (user === this.healthCloudUser) this.healthCloudPending = null; }
    })();
    return this.healthCloudPending;
  }

  private async changeHealthPairing(action: "pair" | "disconnect"): Promise<void> {
    if (this.healthPairBusy) return;
    const user = this.healthCloudUser;
    this.healthPairBusy = true;
    this.healthPairMessage = "";
    this.updateHealthPairing();
    try {
      const link = await this.cloudSync.changeHealthConnection(action);
      if (user !== this.healthCloudUser) return;
      if (action === "pair" && !link) throw new Error("Could not create a pairing link.");
      this.healthPairLink = link;
      this.healthPairMessage = link ? "Open the link on your iPhone to finish pairing. Keep it private." : "Automatic sync disconnected and server readings deleted.";
      if (this.healthCloudPending) await this.healthCloudPending;
      await this.checkHealthConnection(true);
    } catch (error) {
      if (user === this.healthCloudUser) this.healthPairMessage = error instanceof Error ? error.message : "Could not update Apple Health sync.";
    } finally {
      this.healthPairBusy = false;
      this.updateHealthPairing();
    }
  }

  private updateHealthStatus(): void {
    const label = this.root.querySelector<HTMLElement>("[data-health-status]");
    if (label) label.textContent = this.healthBusy ? "Updating Apple Health…" : this.healthConnection
      ? this.healthConnection.lastReceived ? renderHealthStatus(this.healthConnection.lastReceived, "shortcut") : "Waiting for Apple Health"
      : renderHealthStatus(this.healthLastImport, this.healthLastSource, this.healthShortcutEnabled);
    const button = this.root.querySelector<HTMLButtonElement>("[data-health-header]");
    if (button) {
      button.disabled = this.healthBusy;
      button.setAttribute("aria-label", this.healthConnection ? "Refresh Apple Health" : this.useHealthShortcut() ? "Sync Apple Health" : this.healthLastImport ? "Manage Apple Health" : "Connect Apple Health");
    }
    const result = this.root.querySelector<HTMLElement>("[data-health-sync-result]");
    if (result) {
      const help = result.querySelector<HTMLElement>("[data-health-sync-help]");
      if (help) help.hidden = !this.healthShowPaste;
      const status = result.querySelector<HTMLElement>("[role=status]");
      if (status) status.textContent = this.healthShowResult ? this.healthMessage : "";
      const submit = help?.querySelector<HTMLButtonElement>("button[type=submit]");
      if (submit) submit.disabled = this.healthBusy;
    }
  }

  private updateOperatingClock(): void {
    if (this.preview) return;
    const hero = this.root.querySelector<HTMLElement>("[data-operating-hero]");
    if (!hero) return;
    const now = Date.now();
    const state = this.store.snapshot;
    const timeline = dashboardTimeline(state.selectedDate, now, this.fullDay);
    const previous = hero.dataset.daytime;
    hero.innerHTML = renderOperatingHero(state, now, false, this.fullDay);
    hero.dataset.daytime = String(timeline.daytime);
    if (previous !== hero.dataset.daytime) {
      void this.refreshHealthPanel();
      return;
    }
    const line = this.root.querySelector(".health-day-chart .chart-now");
    if (line) {
      const x = String(plotX(timeline.fraction(now)));
      line.setAttribute("x1", x);
      line.setAttribute("x2", x);
    }
  }

  private selectHealthHour(value: string): void {
    const slider = this.root.querySelector<HTMLInputElement>("[data-health-hour]");
    if (!slider) return;
    slider.value = value;
    this.root.querySelectorAll<HTMLElement>("[data-hour-detail]").forEach(item => {
      item.hidden = item.dataset.hourDetail !== value;
      if (!item.hidden) slider.setAttribute("aria-valuetext", item.querySelector("header span")?.textContent ?? "");
    });
    this.root.querySelectorAll(".heart-bar").forEach(bar => { bar.classList.toggle("selected", bar.getAttribute("data-hour") === value); });
  }

  private async runHealthAction(progress: string, action: () => Promise<string>): Promise<void> {
    if (this.healthBusy) return;
    this.healthBusy = true;
    this.healthMessage = progress;
    this.updateHealthStatus();
    const panel = this.root.querySelector("[data-health-panel]");
    panel?.querySelectorAll("button").forEach(button => { button.disabled = true; });
    const status = panel?.querySelector(".health-message");
    if (status) status.textContent = progress;
    const settingsStatus = this.root.querySelector(".health-settings .health-message");
    if (settingsStatus) settingsStatus.textContent = progress;
    try {
      this.healthMessage = await action();
    } catch {
      this.healthMessage = "Could not save health data. Check local storage and try again.";
    } finally {
      this.healthBusy = false;
      this.updateHealthStatus();
      await this.refreshHealthPanel();
      if (this.store.snapshot.activeView === "today" && !this.healthShowResult) this.toast(this.healthMessage);
    }
  }

  private syncHealthShortcut(): void {
    if (!this.healthShortcutEnabled) return;
    this.healthShowPaste = true;
    this.healthShowResult = true;
    this.healthMessage = "Paste the Shortcut result here if the clipboard prompt doesn’t appear.";
    this.updateHealthStatus();
    const status = this.root.querySelector(".health-settings .health-message");
    if (status) status.textContent = this.healthMessage;
    // Safari can leave readText pending while waiting for its native Paste UI.
    // Keep the native text field and its submit button usable during that wait.
    void this.readHealthClipboard();
  }

  private async readHealthClipboard(): Promise<void> {
    if (this.healthBusy) return;
    const request = ++this.healthClipboardRequest;
    let transfer: string;
    try {
      transfer = await navigator.clipboard.readText();
    } catch {
      if (request !== this.healthClipboardRequest || this.healthBusy) return;
      this.healthMessage = "Clipboard access was blocked. Paste the copied result into the box and tap Import pasted result.";
      const status = this.root.querySelector(".health-settings .health-message");
      if (status) status.textContent = this.healthMessage;
      this.updateHealthStatus();
      return;
    }
    if (request !== this.healthClipboardRequest || this.healthBusy || !this.healthShortcutEnabled) return;
    if (plainShortcutCalories(transfer) !== null) {
      const form = this.root.querySelector<HTMLFormElement>("[data-health-shortcut-paste]");
      const input = form?.querySelector<HTMLTextAreaElement>("textarea");
      if (input && !input.value) {
        input.value = transfer;
        this.updateShortcutCaloriePreview(input);
      }
      this.healthMessage = "Calories copied. Check the preview, then tap Import pasted result to save it for today.";
      const status = this.root.querySelector(".health-settings .health-message");
      if (status) status.textContent = this.healthMessage;
      this.updateHealthStatus();
      return;
    }
    void this.runHealthAction("Importing Shortcut result…", () => this.importHealthShortcutTransfer(transfer));
  }

  private updateShortcutCaloriePreview(input: HTMLTextAreaElement): void {
    const preview = input.closest("[data-health-shortcut-paste]")?.querySelector("[data-shortcut-calorie-preview]");
    if (!preview) return;
    const calories = plainShortcutCalories(input.value);
    preview.textContent = calories
      ? `${calorieFormat.format(calories.total)} kcal for today${calories.count > 1 ? ` · ${calories.count} entries` : ""}`
      : "";
  }

  private async importHealthShortcutTransfer(input: string, explicitPaste = false): Promise<string> {
    ++this.healthClipboardRequest;
    const transfer = input.trim();
    if (!transfer) return "There’s no copied result. Add Copy to Clipboard after the Shortcut builds its result, run it again, then tap Sync.";
    if (transfer.length > healthShortcutLimit) return "Use a shorter time window in your Shortcut and sync again.";
    const now = new Date().toISOString();
    let calorieTotal;
    let samples;
    try {
      calorieTotal = parseShortcutCalorieTotal(transfer, now, explicitPaste ? todayKey() : undefined);
      samples = calorieTotal ? [calorieTotal] : parseHealthJson(transfer, now, true);
    } catch (error) {
      if (error instanceof Error && /^(Check reading |Use RC Calories\|)/.test(error.message)) return error.message;
      return "The clipboard doesn’t contain a Routine Command Health transfer.";
    }
    if (!samples.length) return "The Shortcut found no health readings in its time window.";
    const { added, revised } = await saveHealthSamples(samples, now, "shortcut");
    this.healthDays.clear();
    this.healthShowPaste = false;
    const paste = this.root.querySelector<HTMLFormElement>("[data-health-shortcut-paste]");
    paste?.reset();
    const preview = paste?.querySelector("[data-shortcut-calorie-preview]");
    if (preview) preview.textContent = "";
    if (calorieTotal) {
      const date = calorieTotal.attributes.shortcutCalorieDate!;
      const day = date === todayKey() ? "today" : formatShortDate(date);
      return `Synced ${calorieFormat.format(calorieTotal.value!)} kcal consumed for ${day}.`;
    }
    const categories = [
      [metric.sleep, "sleep"], [metric.intake, "food calories"], [metric.active, "active calories"],
      [metric.resting, "resting calories"], [metric.workout, "workouts"], [metric.heart, "heart rate"],
    ].filter(([type]) => samples.some(sample => sample.attributes.type === type)).map(([, label]) => label);
    const summary = added ? `Synced ${added} new ${added === 1 ? "sample" : "samples"}.${categories.length ? ` Received ${categories.join(", ")}.` : ""}` : "Health is up to date.";
    return revised ? `${summary} Updated ${revised} ${revised === 1 ? "record" : "records"}.` : summary;
  }

  private importHealthFile(file: File, backup: boolean): void {
    void this.runHealthAction(backup ? "Restoring health backup…" : "Reading Apple Health export…", async () => {
      const importedAt = new Date().toISOString();
      let result;
      try {
        result = backup ? { samples: parseHealthJson(await file.text(), importedAt), skipped: 0 } : await parseAppleHealthExport(file, importedAt);
      } catch {
        return backup ? "Choose a valid Routine Command backup or Shortcut transfer." : "Choose a valid export.xml or export ZIP from Apple Health.";
      }
      const skipped = result.skipped ? ` ${result.skipped} invalid or unsupported-unit records skipped.` : "";
      if (!result.samples.length) return `No supported samples found.${skipped}`;
      const { added, revised } = await saveHealthSamples(result.samples, importedAt);
      this.healthDays.clear();
      const corrections = revised ? ` Updated ${revised} source revisions.` : "";
      return `Added ${added} samples. ${Math.max(0, result.samples.length - added - revised)} already stored.${corrections}${skipped}`;
    });
  }

  private toast(message: string, tone: "default" | "recovery" = "default"): void {
    const root = this.root.querySelector<HTMLElement>("#toastRoot");
    if (!root) return;
    root.innerHTML = `<div class="toast ${tone === "recovery" ? "recovery" : ""}">${icon(tone === "recovery" ? "sparkles" : "check", 17)} ${escapeHtml(message)}</div>`;
    const toast = root.firstElementChild;
    window.setTimeout(() => {
      if (root.isConnected && root.firstElementChild === toast) root.innerHTML = "";
    }, 2400);
  }

  private showAccountability(notice: AccountabilityNotice): void {
    const root = this.root.querySelector<HTMLElement>("#toastRoot");
    if (!root) return;
    const context = notice.body.split("\n")[0];
    root.innerHTML = `<div class="accountability-alert" role="status"><button class="icon-button" data-action="close-accountability" aria-label="Dismiss challenge">${icon("close", 18)}</button><p class="eyebrow">Command check · Original challenge</p><strong>${escapeHtml(notice.title)}</strong><small>${escapeHtml(context)}</small><p>${escapeHtml(notice.challenge)}</p>${notice.quote ? `<blockquote>“${escapeHtml(notice.quote.text)}”<cite>${escapeHtml(notice.quote.author)} · <a href="${escapeHtml(notice.quote.source)}" target="_blank" rel="noopener noreferrer">Source</a></cite></blockquote>` : ""}<button class="primary-button" data-action="close-accountability">Make the next choice count</button></div>`;
  }

  private openNotificationDate(): void {
    const url = new URL(window.location.href);
    const date = url.searchParams.get("date");
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || toDateKey(parseDateKey(date)) !== date) return;
    this.store.setSelectedDate(date);
    this.store.setActiveView("today");
    url.searchParams.delete("date");
    url.searchParams.delete("habit");
    window.history.replaceState(null, "", url.href);
  }

  private async runPushAction(action: () => Promise<void>, success: string): Promise<void> {
    if (this.pushBusy) return;
    this.pushBusy = true;
    this.pushDeviceMessage = "Working…";
    this.renderPushDeviceStatus();
    try { await action(); this.toast(success); }
    catch (error) { this.toast(error instanceof Error ? error.message : "Push setup could not complete"); }
    finally { this.pushBusy = false; await this.updatePushDeviceStatus(); }
  }

  private async updatePushDeviceStatus(): Promise<void> {
    const unsupported = pushSupportMessage();
    try {
      const subscription = unsupported ? null : await currentPushSubscription();
      this.pushDeviceMessage = unsupported ?? (subscription ? this.store.snapshot.settings.notifications.enabled ? "This device is subscribed. Use Send test notification to check delivery." : "This device is ready; reminders are turned off." : "Not enabled on this device. On iPhone, enable from the installed Home Screen app.");
    } catch { this.pushDeviceMessage = "Could not check this device. Try enabling push again."; }
    this.renderPushDeviceStatus();
  }

  private renderPushDeviceStatus(): void {
    const status = this.root.querySelector<HTMLElement>("[data-push-device-status]");
    if (status) status.textContent = this.pushDeviceMessage;
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="enable-push"], [data-action="test-push"], [data-action="disable-push"]').forEach((button) => {
      button.disabled = this.pushBusy || (button.dataset.action === "test-push" && !this.store.snapshot.settings.notifications.enabled);
    });
  }

  private updateOnlineStatus(): void {
    const banner = this.root.querySelector<HTMLElement>(".offline-banner");
    if (banner) banner.hidden = navigator.onLine;
  }

  private updateCloudSync(snapshot: CloudSyncSnapshot): void {
    void this.checkHealthConnection();
    const sidebarStatus = this.root.querySelector<HTMLElement>("[data-sync-status]");
    if (sidebarStatus) sidebarStatus.innerHTML = renderSyncStatus(snapshot);
    const syncCard = this.root.querySelector<HTMLElement>("[data-cloud-sync-card]");
    if (syncCard) syncCard.outerHTML = renderCloudSync(snapshot);
  }

  private celebrateCompletion(
    habit: Habit,
    recovery: boolean,
    wasDaySecured: boolean,
    beforeMomentum: ReturnType<typeof momentumSummary>,
  ): void {
    this.flushDeferredRender(true);
    const card = this.root.querySelector<HTMLElement>(
      `[data-habit-card-id="${CSS.escape(habit.id)}"]`,
    );
    card?.classList.add("just-completed");
    this.root.querySelector<HTMLElement>(".daily-progress")?.classList.add("energy-gained");

    const afterMomentum = momentumSummary(this.stateWithHealth());
    const dayJustSecured = !wasDaySecured && isDaySecured(
      this.stateWithHealth(),
      this.store.snapshot.selectedDate,
    );
    const rewardJustUnlocked = !beforeMomentum.rewardUnlocked && afterMomentum.rewardUnlocked;
    const rankAdvanced = afterMomentum.rankLevel > beforeMomentum.rankLevel;
    const rare = isRareMoment(`${habit.id}:${this.store.snapshot.selectedDate}:${this.store.snapshot.logs.length}`);

    if (dayJustSecured) {
      const reward = rewardJustUnlocked ? ` Reward unlocked: ${this.store.snapshot.settings.personalReward}.` : "";
      this.showDayReceipt(`${recovery ? "Recovery win. " : ""}Every required box checked. You earned this finish.${reward}`, rare);
    } else if (rewardJustUnlocked) {
      this.showCelebration(
        "Reward unlocked",
        this.store.snapshot.settings.personalReward,
        true,
      );
    } else if (rankAdvanced) {
      this.showCelebration("Rank advanced", afterMomentum.rank, false);
    } else if (recovery) {
      this.toast("Back on course — recovery win.", "recovery");
    } else if (rare) {
      this.showCelebration("Momentum surge", "A small win just became part of the system.", true);
    } else {
      this.toast(habit.direction === "avoid" ? "Stayed clear. Momentum protected." : "Objective complete");
    }
  }

  private showDayReceipt(message = "", rare = false): void {
    const root = this.root.querySelector<HTMLElement>("#celebrationRoot");
    if (!root) return;
    this.root.querySelector<HTMLElement>("#toastRoot")?.replaceChildren();
    root.innerHTML = renderDayReceipt(this.stateWithHealth(), message, rare);
    this.syncDayReceipt();
  }

  private syncDayReceipt(): void {
    const root = this.root.querySelector<HTMLElement>("#celebrationRoot");
    if (root?.querySelector(".day-secured-celebration") && !isDaySecured(this.stateWithHealth(), this.store.snapshot.selectedDate)) root.replaceChildren();
    const open = Boolean(root?.querySelector(".day-secured-celebration"));
    this.root.querySelectorAll<HTMLElement>(".app-main, .sidebar, .bottom-nav, #modalRoot, #toastRoot").forEach(element => { element.inert = open; });
    if (open) queueMicrotask(() => this.root.querySelector<HTMLButtonElement>('[data-action="dismiss-day-receipt"]')?.focus({ preventScroll: true }));
  }

  private dismissDayReceipt(): void {
    this.root.querySelector<HTMLElement>("#celebrationRoot")?.replaceChildren();
    this.syncDayReceipt();
    this.root.querySelector<HTMLElement>("#dayProgressTitle")?.focus({ preventScroll: true });
  }

  private showCelebration(title: string, message: string, rare: boolean): void {
    const root = this.root.querySelector<HTMLElement>("#celebrationRoot");
    if (!root) return;
    root.innerHTML = `
      <div class="celebration ${rare ? "rare" : ""}" role="status">
        <span class="celebration-mark">${icon(rare ? "sparkles" : "check", 30)}</span>
        <p class="eyebrow">Routine Command</p>
        <strong>${escapeHtml(title)}</strong>
        <span>${escapeHtml(message)}</span>
        <i class="spark spark-one"></i><i class="spark spark-two"></i><i class="spark spark-three"></i><i class="spark spark-four"></i>
      </div>`;
    const celebration = root.firstElementChild;
    window.setTimeout(() => {
      if (root.isConnected && root.firstElementChild === celebration) root.innerHTML = "";
    }, 2800);
  }

  private async enableAppBadge(): Promise<void> {
    const badgeNavigator = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
    };
    if (!badgeNavigator.setAppBadge) {
      this.toast("Install Routine Command on your Home Screen to use the count badge");
      return;
    }
    if ("Notification" in window && Notification.permission !== "granted") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        this.toast("Notification permission is required by iPhone for icon badges");
        return;
      }
    }
    this.store.updateSettings({ appBadgeEnabled: true });
    await this.updateAppBadge();
    this.toast("Home Screen count enabled");
  }

  private async updateAppBadge(): Promise<void> {
    if (!this.store.snapshot.settings.appBadgeEnabled) return;
    const badgeNavigator = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    try {
      const remaining = remainingRequiredToday(this.stateWithHealth());
      if (remaining > 0) await badgeNavigator.setAppBadge?.(remaining);
      else await badgeNavigator.clearAppBadge?.();
    } catch (error) {
      console.warn("Could not update the Routine Command app badge.", error);
    }
  }

  private async clearAppBadge(): Promise<void> {
    const badgeNavigator = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
    try {
      await badgeNavigator.clearAppBadge?.();
    } catch (error) {
      console.warn("Could not clear the Routine Command app badge.", error);
    }
  }
}

function numberOrNull(value: FormDataEntryValue | null): number | null {
  if (value === null || String(value).trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isTargetValid(comparator: Comparator, minimum: number | null, maximum: number | null): boolean {
  if (comparator === "lte") return maximum !== null;
  if (comparator === "between") return minimum !== null && maximum !== null && minimum <= maximum;
  return minimum !== null;
}

function toLocalKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isRareMoment(seed: string): boolean {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return hash % 9 === 0;
}
