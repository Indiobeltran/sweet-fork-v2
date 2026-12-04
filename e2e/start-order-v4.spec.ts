import { expect, test, type Locator, type Page } from "@playwright/test";

// v4 inquiry wizard UI checks, run at 390x844 (phone) and 1280x800 (desktop).
// /api/inquiries is always intercepted: these tests never send a real inquiry.

const MOCK_CONFIRMATION = {
  inquiryId: "11111111-1111-4111-8111-111111111111",
  persisted: true,
  referenceCode: "SF-E2E-0001",
};

function futureDate(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function isPhone(page: Page) {
  return (page.viewportSize()?.width ?? 1280) < 1024;
}

function actionBar(page: Page) {
  return page.locator("[data-v4-action-bar]");
}

function tracker(page: Page) {
  return isPhone(page)
    ? page.getByRole("progressbar", { name: "Inquiry progress" }).first()
    : page.getByRole("list", { name: "Inquiry steps" });
}

async function mockInquiryApi(page: Page) {
  const calls: string[] = [];
  await page.route("**/api/inquiries", async (route) => {
    calls.push(route.request().postData() ?? "");
    // A short delay keeps the request pending long enough to catch a double send.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_CONFIRMATION),
    });
  });
  return calls;
}

async function openWizard(page: Page) {
  await page.goto("/start-order", { waitUntil: "networkidle" });
  // The Next.js dev-only badge sits over the bottom-left corner; it never ships to production.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await expect(page.getByRole("heading", { name: "Request a custom quote" })).toBeVisible();
}

async function press(page: Page, locator: Locator) {
  if (isPhone(page)) {
    await locator.tap();
  } else {
    await locator.click();
  }
}

async function continueToNextStep(page: Page) {
  await press(page, page.getByRole("button", { name: /^Continue/ }));
}

async function waitForStep(page: Page, stepNumber: number) {
  await expect(page.getByText(new RegExp(`Step ${stepNumber} of 5`)).first()).toBeVisible();
  // Let the smooth landing scroll settle.
  await page.waitForTimeout(900);
}

async function completeStep1(page: Page) {
  await press(page, page.getByRole("button", { name: /Custom Cakes/ }).first());
  await continueToNextStep(page);
  await waitForStep(page, 2);
}

async function completeStep2(page: Page) {
  await press(page, page.getByRole("button", { name: "Birthday", exact: true }));
  await page.locator("#v4-event-date").fill(futureDate(30));
  await press(page, page.getByRole("button", { name: /Pickup in Centerville/ }));
  await continueToNextStep(page);
  await waitForStep(page, 3);
}

async function completeStep3(page: Page) {
  await press(page, page.getByRole("button", { name: "20", exact: true }).first());
  await continueToNextStep(page);
  await waitForStep(page, 4);
}

async function completeStep4(page: Page) {
  await continueToNextStep(page);
  await waitForStep(page, 5);
}

async function fillContact(page: Page) {
  await page.locator("#v4-customer-name").fill("Jordan Avery");
  await page.locator("#v4-customer-phone").fill("(801) 555-0142");
  await page.locator("#v4-customer-email").fill("jordan@example.com");
}

async function expectActionBarVisible(page: Page) {
  const bar = actionBar(page);
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  if (!box || !viewport) {
    return;
  }
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);

  if (isPhone(page)) {
    const position = await bar.evaluate((element) => getComputedStyle(element).position);
    expect(position).toBe("fixed");
    // Pinned to the bottom edge (no keyboard in headless Chromium).
    expect(Math.abs(box.y + box.height - viewport.height)).toBeLessThanOrEqual(1);
  }
}

async function expectTrackerFullyVisible(page: Page) {
  const header = await page.locator("body header").first().boundingBox();
  const box = await tracker(page).boundingBox();
  const viewport = page.viewportSize();
  expect(header).not.toBeNull();
  expect(box).not.toBeNull();
  if (!header || !box || !viewport) {
    return;
  }
  expect(box.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

async function topOf(locator: Locator) {
  const box = await locator.boundingBox();
  return box ? box.y : Number.NaN;
}

test.describe("v4 wizard: action bar", () => {
  test("stays visible (and fixed on phone) after focus and blur, at the top of steps 4 and 5", async ({ page }) => {
    await mockInquiryApi(page);
    await openWizard(page);
    await completeStep1(page);
    await completeStep2(page);
    await completeStep3(page);

    // Top of step 4
    await expectActionBarVisible(page);
    const theme = page.locator("#v4-inspiration-text");
    await theme.focus();
    await expectActionBarVisible(page);
    await theme.fill("Soft garden party, pale florals");
    await theme.blur();
    await page.waitForTimeout(300);
    await expectActionBarVisible(page);

    await completeStep4(page);

    // Top of step 5
    await expectActionBarVisible(page);
    const name = page.locator("#v4-customer-name");
    await name.focus();
    await expectActionBarVisible(page);
    await name.fill("Jordan Avery");
    await name.blur();
    await page.waitForTimeout(300);
    await expectActionBarVisible(page);
  });
});

test.describe("v4 wizard: errors", () => {
  test("step 1 shows one friendly message and no top alert", async ({ page }) => {
    await openWizard(page);
    await continueToNextStep(page);
    await page.waitForTimeout(500);
    await expect(page.getByText("Pick at least one dessert to continue.")).toHaveCount(1);
    await expect(page.getByText("Select at least one product to continue.")).toHaveCount(0);
    // No top-of-step alert box (Next's empty route announcer is ignored).
    await expect(page.locator('[role="alert"]').filter({ hasText: /\S/ })).toHaveCount(0);
  });

  test("picking Delivery does not show a ZIP error until the customer leaves the field or continues", async ({ page }) => {
    await openWizard(page);
    await completeStep1(page);
    await press(page, page.getByRole("button", { name: /Delivery \(quoted by distance\)/ }));
    await expect(page.locator("#v4-delivery-zip")).toBeVisible();
    await expect(page.getByText(/ZIP code/)).toHaveCount(0);
  });

  test("nothing above the field moves more than 2px when an error appears or clears", async ({ page }) => {
    await openWizard(page);
    await completeStep1(page);
    await completeStep2(page);
    await completeStep3(page);
    await completeStep4(page);
    await fillContact(page);

    const email = page.locator("#v4-customer-email");
    await email.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const watched = [
      page.locator("#v4-customer-name"),
      page.locator("#v4-customer-phone"),
      email,
      page.getByText("How should I send your quote?"),
    ];
    const measure = async () => Promise.all(watched.map(topOf));

    await email.fill("jordan@example");
    const before = await measure();
    await email.blur();
    await expect(page.locator("#customerEmail-error")).toBeVisible();
    const withError = await measure();
    withError.forEach((value, index) => {
      expect(Math.abs(value - before[index])).toBeLessThanOrEqual(2);
    });

    await email.fill("jordan@example.com");
    await expect(page.locator("#customerEmail-error")).toHaveCount(0);
    const cleared = await measure();
    cleared.forEach((value, index) => {
      expect(Math.abs(value - before[index])).toBeLessThanOrEqual(2);
    });

    // The review summary above these fields must not grow while the customer types below it.
    // Page-relative position, so scrolling the typed field into view does not count as a shift.
    const namePageTop = () =>
      page
        .locator("#v4-customer-name")
        .evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
    const nameTop = await namePageTop();
    await page.locator("#v4-instagram-handle").pressSequentially("@jordan.avery.celebrations", { delay: 5 });
    expect(Math.abs((await namePageTop()) - nameTop)).toBeLessThanOrEqual(2);
  });

  test("a failed Continue focuses the first invalid field", async ({ page }) => {
    await openWizard(page);
    await completeStep1(page);
    await continueToNextStep(page);
    await page.waitForTimeout(900);
    const focusedId = await page.evaluate(() => document.activeElement?.textContent ?? "");
    expect(focusedId).toContain("Birthday");
    await expect(page.getByText("Step 2 of 5").first()).toBeVisible();
  });
});

test.describe("v4 wizard: step landing", () => {
  test("every step change lands with the tracker fully visible and the heading focused", async ({ page }) => {
    await openWizard(page);
    await expectTrackerFullyVisible(page);

    // Scroll down first so each landing has to move the page.
    const scrollDown = async () => {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(250);
    };

    await press(page, page.getByRole("button", { name: /Custom Cakes/ }).first());
    await scrollDown();
    await continueToNextStep(page);
    await waitForStep(page, 2);
    await expectTrackerFullyVisible(page);
    await expect(page.locator("h2[tabindex='-1']:focus")).toHaveCount(1);

    await press(page, page.getByRole("button", { name: "Birthday", exact: true }));
    await page.locator("#v4-event-date").fill(futureDate(30));
    await press(page, page.getByRole("button", { name: /Pickup in Centerville/ }));
    await scrollDown();
    await continueToNextStep(page);
    await waitForStep(page, 3);
    await expectTrackerFullyVisible(page);

    await press(page, page.getByRole("button", { name: "20", exact: true }).first());
    await scrollDown();
    await continueToNextStep(page);
    await waitForStep(page, 4);
    await expectTrackerFullyVisible(page);

    await scrollDown();
    await continueToNextStep(page);
    await waitForStep(page, 5);
    await expectTrackerFullyVisible(page);

    await scrollDown();
    await press(page, page.getByRole("button", { name: "Back" }));
    await waitForStep(page, 4);
    await expectTrackerFullyVisible(page);

    await scrollDown();
    await press(page, page.getByRole("button", { name: "Back" }));
    await waitForStep(page, 3);
    await expectTrackerFullyVisible(page);

    await scrollDown();
    await press(page, page.getByRole("button", { name: "Back" }));
    await waitForStep(page, 2);
    await expectTrackerFullyVisible(page);

    await scrollDown();
    await press(page, page.getByRole("button", { name: "Back" }));
    await waitForStep(page, 1);
    await expectTrackerFullyVisible(page);
  });
});

test.describe("v4 wizard: send", () => {
  test("typing in the note and tapping Send once fires exactly one request", async ({ page }) => {
    const calls = await mockInquiryApi(page);
    await openWizard(page);
    await completeStep1(page);
    await completeStep2(page);
    await completeStep3(page);
    await completeStep4(page);
    await fillContact(page);

    await press(page, page.getByRole("button", { name: /Add a note/ }));
    const note = page.locator("#v4-additional-note");
    await note.click();
    await note.pressSequentially("Please deliver to the side door.", { delay: 5 });

    // The note is still focused: a single tap on Send must go through.
    await press(page, page.getByRole("button", { name: /Send my request/ }));
    await expect(
      page.getByRole("heading", { name: "Your celebration details are in." }),
    ).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(800);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0])).toBeTruthy();
  });
});
