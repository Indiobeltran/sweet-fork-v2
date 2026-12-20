import { expect, test, type Locator, type Page } from "@playwright/test";

// "Describe your order" on /start-order, at 390x844 (phone) and 1280x800 (desktop).
// /api/inquiries/describe and /api/inquiries are always intercepted: no model call, no real inquiry.

const NOTE = "Birthday cake for my son's party, about 25 people. He loves strawberry. One guest is allergic to nuts.";

function futureDate(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function isPhone(page: Page) {
  return (page.viewportSize()?.width ?? 1280) < 1024;
}

async function press(page: Page, locator: Locator) {
  if (isPhone(page)) {
    await locator.tap();
  } else {
    await locator.click();
  }
}

async function openWizard(page: Page) {
  await page.goto("/start-order", { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await expect(page.getByRole("heading", { name: "Request a custom quote" })).toBeVisible();
}

async function waitForStep(page: Page, stepNumber: number) {
  await expect(page.getByText(new RegExp(`Step ${stepNumber} of 5`)).first()).toBeVisible();
  await page.waitForTimeout(900);
}

async function mockSend(page: Page) {
  const calls: string[] = [];
  await page.route("**/api/inquiries", async (route) => {
    calls.push(route.request().postData() ?? "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ inquiryId: "11111111-1111-4111-8111-111111111111", persisted: true, referenceCode: "SF-E2E-0002" }),
    });
  });
  return calls;
}

async function mockDescribe(page: Page, status: number, body: unknown) {
  const calls: string[] = [];
  await page.route("**/api/inquiries/describe", async (route) => {
    calls.push(route.request().postData() ?? "");
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return calls;
}

async function openDescribe(page: Page) {
  await press(page, page.getByRole("button", { name: "Describe your order", exact: true }));
  await expect(page.locator("#v4-describe-note")).toBeVisible();
}

async function sendFromReview(page: Page) {
  await page.locator("#v4-customer-name").fill("Jordan Avery");
  await page.locator("#v4-customer-phone").fill("(801) 555-0142");
  await page.locator("#v4-customer-email").fill("jordan@example.com");
  await press(page, page.getByRole("button", { name: /Send my request/ }));
  await expect(page.getByRole("heading", { name: "Your celebration details are in." })).toBeVisible({ timeout: 15_000 });
}

test.describe("describe: the second door", () => {
  test("the form is preselected; the other door swaps in the note box and hides the action bar", async ({ page }) => {
    await openWizard(page);
    await expect(page.getByRole("button", { name: "Fill out the form", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Dessert selections" })).toBeVisible();

    await openDescribe(page);
    await expect(page.getByRole("button", { name: "Describe your order", exact: true })).toHaveAttribute("aria-pressed", "true");
    // One box, not "step 1 of 5": the step tracker and the required-fields line are hidden here.
    await expect(page.getByText(/Step 1 of 5/).locator("visible=true")).toHaveCount(0);
    // The top choice is the only way back (no second "step by step" link).
    await expect(page.locator("[data-describe-panel]").getByRole("button")).toHaveCount(1);
    await expect(page.getByText(/Go step by step, or describe/)).toHaveCount(0);
    await expect(page.locator("[data-v4-action-bar]")).toBeHidden();
    await expect(page.getByRole("link", { name: "How your note is handled" })).toHaveAttribute("href", "/privacy#describe-note");
    // No "AI" label anywhere on the order screen.
    await expect(page.locator("main")).not.toContainText(/\bAI\b/);

    await press(page, page.getByRole("button", { name: "Fill out the form", exact: true }));
    await expect(page.getByRole("group", { name: "Dessert selections" })).toBeVisible();
    await expect(page.locator("[data-v4-action-bar]")).toBeVisible();
    await expect(page.getByText(/Step 1 of 5/).locator("visible=true").first()).toBeVisible();
    await expect(page.getByText("Select Desserts").locator("visible=true").first()).toBeVisible();
    // One sentence under the choices says how they differ; the describe screen's own label replaces it.
    await expect(page.getByText("Go step by step, or describe your order and I'll fill in the form for you.")).toBeVisible();
  });

  test("a too-short note asks for more and sends nothing", async ({ page }) => {
    const calls = await mockDescribe(page, 200, {});
    await openWizard(page);
    await openDescribe(page);
    await page.locator("#v4-describe-note").fill("cake please");
    await press(page, page.getByRole("button", { name: "Fill in my form" }));
    await expect(page.getByText("Tell me a little more")).toBeVisible();
    expect(calls).toHaveLength(0);
  });
});

test.describe("describe: quick check", () => {
  test("shows what was caught, asks only what is missing, shows the allergen note, and lands on Review", async ({ page }) => {
    const eventDate = futureDate(45);
    await mockDescribe(page, 200, {
      fields: {
        allergyNotes: "One guest is allergic to nuts",
        eventDate,
        eventType: "Birthday",
        guestCount: 25,
        items: [{ productType: "custom-cake", count: 25, countFromGuests: true, flavors: ["strawberry"] }],
      },
      filledCount: 5,
    });
    const sends = await mockSend(page);
    await openWizard(page);
    await openDescribe(page);
    await page.locator("#v4-describe-note").fill(NOTE);
    await press(page, page.getByRole("button", { name: "Fill in my form" }));

    await expect(page.getByRole("heading", { name: "Did I get this right?" })).toBeFocused();
    const check = page.locator("[data-describe-check]");
    await expect(check).toContainText("25 servings");
    await expect(check).toContainText("strawberry");
    await expect(page.locator("#v4-describe-date")).toHaveValue(eventDate);
    await expect(page.locator("[data-describe-allergen]")).toContainText("home kitchen");
    // Date, dessert and occasion are known: only pickup/delivery and time of day are asked.
    await expect(check.getByRole("group", { name: "Pickup or delivery?" })).toBeVisible();
    await expect(check.getByRole("group", { name: /Best time of day/ })).toBeVisible();
    await expect(check.getByRole("group", { name: "What are we celebrating?" })).toHaveCount(0);

    await press(page, check.getByRole("button", { name: "Pickup in Centerville" }));
    await press(page, check.getByRole("button", { name: "Looks right", exact: true }));
    await waitForStep(page, 5);

    await sendFromReview(page);
    expect(sends).toHaveLength(1);
    // Saved with the inquiry so Melissa can tell which requests came through "Describe your order".
    expect(JSON.parse(sends[0]).intakeMode).toBe("describe");
    const sent = JSON.parse(sends[0]).payload;
    expect(sent.eventDate).toBe(eventDate);
    expect(sent.eventType).toBe("Birthday");
    expect(sent.fulfillmentMethod).toBe("pickup");
    expect(sent.orderItems[0]).toMatchObject({ productType: "custom-cake", servings: 25 });
    expect(sent.additionalNotes).toContain(NOTE);
  });

  test("a read that misses a must-have stops on that form step", async ({ page }) => {
    await mockDescribe(page, 200, {
      fields: { items: [{ productType: "cupcakes", count: 24, flavors: [] }], eventType: "Birthday", fulfillmentMethod: "pickup" },
      filledCount: 3,
    });
    await openWizard(page);
    await openDescribe(page);
    await page.locator("#v4-describe-note").fill("Two dozen cupcakes for a birthday, we'll pick up.");
    await press(page, page.getByRole("button", { name: "Fill in my form" }));
    await expect(page.locator("#v4-describe-date")).toHaveValue("");
    await press(page, page.getByRole("button", { name: "Looks right", exact: true }));
    // No date yet: the form takes over on the event step.
    await waitForStep(page, 2);
    await expect(page.locator("#v4-event-date")).toHaveValue("");
  });
});

test.describe("describe: fallback", () => {
  test("a failed read returns to the form with a calm message and keeps the note for the last step", async ({ page }) => {
    await mockDescribe(page, 503, { error: "unavailable" });
    const sends = await mockSend(page);
    await openWizard(page);
    await openDescribe(page);
    await page.locator("#v4-describe-note").fill(NOTE);
    await press(page, page.getByRole("button", { name: "Fill in my form" }));

    await expect(page.getByRole("status").filter({ hasText: "couldn't read that just now" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Fill out the form", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Dessert selections" })).toBeVisible();

    // Finish the classic form.
    await press(page, page.getByRole("button", { name: /Custom Cakes/ }).first());
    await press(page, page.getByRole("button", { name: /^Continue/ }));
    await waitForStep(page, 2);
    await press(page, page.getByRole("button", { name: "Birthday", exact: true }));
    await page.locator("#v4-event-date").fill(futureDate(30));
    await press(page, page.getByRole("button", { name: /Pickup in Centerville/ }));
    await press(page, page.getByRole("button", { name: /^Continue/ }));
    await waitForStep(page, 3);
    await press(page, page.getByRole("button", { name: "20", exact: true }).first());
    await press(page, page.getByRole("button", { name: /^Continue/ }));
    await waitForStep(page, 4);
    await press(page, page.getByRole("button", { name: /^Continue/ }));
    await waitForStep(page, 5);

    await sendFromReview(page);
    expect(JSON.parse(sends[0]).payload.additionalNotes).toContain(NOTE);
    // The read never filled the form, so this one counts as the form.
    expect(JSON.parse(sends[0]).intakeMode).toBe("form");
  });

  test("the privacy page explains the note once, where the link lands", async ({ page }) => {
    await page.goto("/privacy#describe-note", { waitUntil: "networkidle" });
    await expect(page.locator("#describe-note")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "If you describe your order in your own words" })).toHaveCount(1);
  });

  test("switching to the form and back keeps what was typed", async ({ page }) => {
    const calls = await mockDescribe(page, 200, {});
    await openWizard(page);
    await openDescribe(page);
    await page.locator("#v4-describe-note").fill(NOTE);
    await press(page, page.getByRole("button", { name: "Fill out the form", exact: true }));
    await expect(page.getByRole("group", { name: "Dessert selections" })).toBeVisible();
    await openDescribe(page);
    await expect(page.locator("#v4-describe-note")).toHaveValue(NOTE);
    expect(calls).toHaveLength(0);
  });

  test("\"Edit my note\" returns from the quick check with the note intact", async ({ page }) => {
    await mockDescribe(page, 200, { fields: { eventType: "Birthday", items: [] }, filledCount: 1 });
    await openWizard(page);
    await openDescribe(page);
    await page.locator("#v4-describe-note").fill(NOTE);
    await press(page, page.getByRole("button", { name: "Fill in my form" }));
    await press(page, page.getByRole("button", { name: "Edit my note" }));
    await expect(page.locator("#v4-describe-note")).toHaveValue(NOTE);
    await expect(page.locator("#v4-describe-note")).toBeFocused();
  });
});
