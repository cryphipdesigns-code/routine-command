import type { Page } from "@playwright/test";

export async function openTodayHealth(page: Page) {
  const panel = page.locator("[data-today-health]");
  if (!(await panel.evaluate((detail: HTMLDetailsElement) => detail.open))) await panel.locator("summary").first().click();
}
