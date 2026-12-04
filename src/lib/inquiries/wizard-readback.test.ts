import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  customerSafeSummary,
  isStartOrderWizardSummary,
  parseCustomerAdditionalNotes,
  // @ts-expect-error Node's strip-types test runner needs the .ts extension.
} from "./wizard-readback.ts";

describe("parseCustomerAdditionalNotes", () => {
  it("returns empty values for missing notes", () => {
    assert.deepEqual(parseCustomerAdditionalNotes(null), {
      allergyNotes: null,
      freeText: "",
      preferredTime: null,
      venueAddress: null,
    });
    assert.equal(parseCustomerAdditionalNotes("   ").freeText, "");
  });

  it("splits the v4 structured lines from the customer's own words", () => {
    const parsed = parseCustomerAdditionalNotes(
      [
        "Preferred time: Morning (9 a.m. to 12 p.m.)",
        "Delivery address or venue: Eldredge Manor, 123 Main St, Centerville",
        "Allergy or ingredient notes: One guest has a tree nut allergy",
        "",
        "Instead of kits, could I just get the icing?",
        "Thank you!",
      ].join("\n"),
    );

    assert.equal(parsed.preferredTime, "Morning (9 a.m. to 12 p.m.)");
    assert.equal(parsed.venueAddress, "Eldredge Manor, 123 Main St, Centerville");
    assert.equal(parsed.allergyNotes, "One guest has a tree nut allergy");
    assert.equal(parsed.freeText, "Instead of kits, could I just get the icing?\nThank you!");
  });

  it("keeps plain notes untouched", () => {
    const parsed = parseCustomerAdditionalNotes("Gluten-free question for one guest");
    assert.equal(parsed.freeText, "Gluten-free question for one guest");
    assert.equal(parsed.allergyNotes, null);
  });

  it("reads legacy dietary chip lines as allergy notes", () => {
    const parsed = parseCustomerAdditionalNotes("Dietary needs: Gluten-free, Other: no sesame");
    assert.equal(parsed.allergyNotes, "Gluten-free, no sesame");
    assert.equal(parsed.freeText, "");
  });

  it("normalizes Windows line endings", () => {
    const parsed = parseCustomerAdditionalNotes("Preferred time: Evening (after 6 p.m.)\r\nSee you then");
    assert.equal(parsed.preferredTime, "Evening (after 6 p.m.)");
    assert.equal(parsed.freeText, "See you then");
  });
});

describe("Start Order wizard internal summary", () => {
  const wizardSummary =
    "SF-36376648 submitted from the Start Order wizard. Holiday gathering on 2026-12-23 via pickup. Budget: $150 to $300 (Some flexibility). Signals: clarity medium, priority standard, urgency standard.";

  it("recognizes the wizard's Studio-only summary", () => {
    assert.equal(isStartOrderWizardSummary(wizardSummary), true);
    assert.equal(isStartOrderWizardSummary("DIY Kits (12 kits)"), false);
    assert.equal(isStartOrderWizardSummary(null), false);
  });

  it("never returns the wizard summary as customer-safe text", () => {
    assert.equal(customerSafeSummary(wizardSummary), null);
    assert.equal(customerSafeSummary("  8-inch Custom Cake  "), "8-inch Custom Cake");
    assert.equal(customerSafeSummary(""), null);
  });
});
