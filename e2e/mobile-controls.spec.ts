import { expect, test } from "@playwright/test";

test("fits the six check-ins above the tab bar and keeps plan changes in one menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/");
  const actions = page.locator('[data-habit-group="build"] .completion-button');
  await expect(actions).toHaveCount(6);
  expect(await actions.evaluateAll(elements => {
    const nav = document.querySelector(".bottom-nav")!.getBoundingClientRect();
    const bottom = nav.height ? nav.top : innerHeight;
    return elements.every(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= bottom && bounds.width >= 44 && bounds.height >= 44;
    });
  })).toBe(true);
  await expect(page.locator('.today-view [data-action="day-exception"]')).toHaveCount(0);
  await page.getByLabel(/^Day options/).click();
  await page.getByRole("button", { name: "Adjust today’s plan", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Adjust day plan", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Excuse for this day", exact: true })).toBeVisible();
});

test("keeps labeled Avoid targets tappable on a narrow phone in every result state", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 660 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.locator('[data-view="habits"]:visible').first().click();
  await page.getByRole("button", { name: "Add habit" }).click();
  await page.getByLabel("Name").fill("No alcohol");
  await page.getByRole("radio", { name: /Avoid/ }).check();
  await page.locator("#habitForm").getByRole("button", { name: "Add habit", exact: true }).click();
  await page.locator('[data-view="today"]:visible').first().click();
  await page.locator('[data-today-disclosure="avoids"] > summary').click();
  const card = page.locator(".habit-check", { hasText: "No alcohol" });
  const checkSizes = async () => expect(await card.locator(".avoid-actions > button").evaluateAll(elements =>
    elements.length === 2 && elements.every(element => {
      const { width, height } = element.getBoundingClientRect();
      return width >= 44 && height >= 44;
    }))).toBe(true);
  await checkSizes();
  await card.getByRole("button", { name: "Held: No alcohol", exact: true }).click();
  await expect(card.getByRole("button", { name: "Undo held: No alcohol", exact: true })).toHaveAttribute("aria-pressed", "true");
  await checkSizes();
  await card.getByRole("button", { name: "Slipped: No alcohol", exact: true }).click();
  await expect(card.getByRole("button", { name: "Undo slip: No alcohol", exact: true })).toHaveAttribute("aria-pressed", "true");
  await checkSizes();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("keeps every Settings time field aligned, usable, and inside narrow phone cards", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-view="settings"]:visible').first().click();
  const times = page.locator('.settings-view input[type="time"]');
  await expect(times).toHaveCount(6);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const layouts = await times.evaluateAll(inputs => inputs.map(input => {
      const rect = input.getBoundingClientRect();
      const field = input.closest(".time-control-field")!;
      const container = field.getBoundingClientRect();
      const label = field.querySelector("label")!.getBoundingClientRect();
      const reset = field.querySelector(".time-reset-button")!.getBoundingClientRect();
      const style = getComputedStyle(input);
      return {
        left: rect.left, right: rect.right, width: rect.width, height: rect.height,
        containerLeft: container.left, containerRight: container.right,
        labelRight: label.right, resetLeft: reset.left,
        headingBottom: Math.max(label.bottom, reset.bottom), top: rect.top,
        fontSize: style.fontSize, appearance: style.appearance, textAlign: style.textAlign,
        display: style.display, alignItems: style.alignItems,
      };
    }));
    for (const layout of layouts) {
      expect(layout.height).toBe(44);
      expect(layout.width).toBeGreaterThanOrEqual(200);
      expect(layout.fontSize).toBe("16px");
      expect(layout.appearance).toBe("none");
      expect(layout.textAlign).toBe("left");
      expect(layout.display).toBe("flex");
      expect(layout.alignItems).toBe("center");
      expect(layout.left).toBeGreaterThanOrEqual(layout.containerLeft);
      expect(layout.right).toBeLessThanOrEqual(layout.containerRight);
      expect(layout.labelRight).toBeLessThanOrEqual(layout.resetLeft);
      expect(layout.top).toBeGreaterThan(layout.headingBottom);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.getByLabel("Evening reminder time", { exact: true }).fill("19:45");
  await page.getByLabel("Quiet hours start", { exact: true }).fill("23:00");
  await page.getByLabel("Wake by", { exact: true }).fill("06:30");
  await page.reload();
  await expect(page.getByLabel("Evening reminder time", { exact: true })).toHaveValue("19:45");
  await expect(page.getByLabel("Quiet hours start", { exact: true })).toHaveValue("23:00");
  await expect(page.getByLabel("Wake by", { exact: true })).toHaveValue("06:30");
  await page.getByRole("button", { name: "Reset Evening reminder time", exact: true }).click();
  await expect(page.getByLabel("Evening reminder time", { exact: true })).toHaveValue("20:30");
});
