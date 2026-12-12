import { expect, test } from "@playwright/test";

test.use({ timezoneId: "America/Los_Angeles" });

test("opens operating level first, saves corrections and isolates simulated data", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-02T20:00:00Z"));
  await page.goto("/");
  const hero = page.getByRole("heading", { name: "Operating level", exact: true });
  await expect(hero).toBeInViewport();
  await expect(page.locator("[data-operating-value]")).toHaveText("0.0");
  await expect(page.getByRole("heading", { name: "Nutrition & energy" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check in" })).toBeInViewport();
  await page.getByRole("button", { name: "Check in" }).click();
  await page.getByRole("button", { name: "Complete Sunlight", exact: true }).click();
  await expect(page.locator("[data-operating-value]")).toHaveText(/[-−]12.0/);
  await page.getByRole("button", { name: "Edit occurrence: Sunlight" }).click();
  await page.getByLabel("Occurred at").fill("2026-11-02T10:50");
  await page.getByRole("button", { name: "Save occurrence" }).click();
  await expect(page.locator("[data-operating-value]")).toHaveText(/^\+/);
  const originalCurveValue = await page.locator("[data-operating-value]").textContent();
  await expect(page.getByRole("button", { name: "Undo Sunlight", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".behavior-timeline time")).toHaveText("10:50 AM");

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByText("Simulated data", { exact: true })).toBeVisible();
  await expect(page.locator(".physiology-panel")).toContainText("SDNN");
  await expect(page.locator(".nutrition-panel")).toContainText("1,840 kcal");
  await expect(page.locator(".macro-bar span")).toHaveCount(3);
  await page.getByLabel("Hourly detail").selectOption("2");
  await expect(page.locator("[data-hour-detail='2']")).toBeVisible();
  await page.getByRole("button", { name: "Exit preview" }).click();
  await expect(page.locator(".behavior-timeline time")).toHaveCount(1);
  await expect(page.locator(".behavior-timeline")).not.toContainText("Morning run");

  await page.locator('[data-view="habits"]:visible').first().click();
  await page.getByRole("button", { name: "Edit Sunlight", exact: true }).click();
  await page.getByLabel("Immediate magnitude").fill("20");
  await expect(page.locator("[data-curve-preview]")).toContainText("Delayed peak 2.3");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.locator('[data-view="today"]:visible').first().click();
  await expect(page.locator("[data-operating-value]")).toHaveText(originalCurveValue!);
});
