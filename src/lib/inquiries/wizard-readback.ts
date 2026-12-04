// Reads text the Start Order wizard writes into inquiry columns back into
// structured values for Studio. Pure functions only: this module is imported
// by server code, the Studio board, and Node's strip-types test runner.

// These prefixes must match the lines built by buildStructuredLogisticsLines()
// in src/components/inquiry/wizard-v4-helpers.ts. The round-trip test in
// wizard-readback.test.ts fails if the two drift apart.
const PREFERRED_TIME_PREFIX = "Preferred time: ";
const DELIVERY_VENUE_PREFIX = "Delivery address or venue: ";
const ALLERGY_NOTES_PREFIX = "Allergy or ingredient notes: ";
const LEGACY_DIETARY_NEEDS_PREFIX = "Dietary needs: ";

export type ParsedCustomerNotes = {
  allergyNotes: string | null;
  freeText: string;
  preferredTime: string | null;
  venueAddress: string | null;
};

/**
 * Splits an inquiry's additional_notes into the structured lines the v4
 * wizard folds into it (preferred time, delivery venue, allergy note) and the
 * customer's own free text. Lines that do not match a prefix stay in freeText.
 */
export function parseCustomerAdditionalNotes(
  additionalNotes: string | null | undefined,
): ParsedCustomerNotes {
  const result: ParsedCustomerNotes = {
    allergyNotes: null,
    freeText: "",
    preferredTime: null,
    venueAddress: null,
  };

  if (!additionalNotes || !additionalNotes.trim()) {
    return result;
  }

  const remainingLines: string[] = [];

  for (const line of additionalNotes.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();

    if (!result.preferredTime && trimmed.startsWith(PREFERRED_TIME_PREFIX)) {
      const value = trimmed.slice(PREFERRED_TIME_PREFIX.length).trim();
      if (value) {
        result.preferredTime = value;
        continue;
      }
    }

    if (!result.venueAddress && trimmed.startsWith(DELIVERY_VENUE_PREFIX)) {
      const value = trimmed.slice(DELIVERY_VENUE_PREFIX.length).trim();
      if (value) {
        result.venueAddress = value;
        continue;
      }
    }

    if (!result.allergyNotes && trimmed.startsWith(ALLERGY_NOTES_PREFIX)) {
      const value = trimmed.slice(ALLERGY_NOTES_PREFIX.length).trim();
      if (value) {
        result.allergyNotes = value;
        continue;
      }
    }

    if (!result.allergyNotes && trimmed.startsWith(LEGACY_DIETARY_NEEDS_PREFIX)) {
      const value = trimmed
        .slice(LEGACY_DIETARY_NEEDS_PREFIX.length)
        .split(",")
        .map((part) => part.trim().replace(/^Other:\s*/i, ""))
        .filter(Boolean)
        .join(", ");
      if (value) {
        result.allergyNotes = value;
        continue;
      }
    }

    remainingLines.push(line);
  }

  result.freeText = remainingLines.join("\n").trim();
  return result;
}

const START_ORDER_WIZARD_SUMMARY_PATTERN = /^\S+ submitted from the Start Order wizard\./;

/**
 * True for the internal summary the Start Order wizard writes on submit
 * ("SF-… submitted from the Start Order wizard. … Budget … Signals …").
 * That text is for Studio only: it must never reach a Square invoice, and it
 * is not a kitchen note.
 */
export function isStartOrderWizardSummary(value: string | null | undefined): boolean {
  return Boolean(value && START_ORDER_WIZARD_SUMMARY_PATTERN.test(value.trim()));
}

/** Returns the summary unless it is the wizard's internal Studio-only text. */
export function customerSafeSummary(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || isStartOrderWizardSummary(trimmed)) {
    return null;
  }
  return trimmed;
}
