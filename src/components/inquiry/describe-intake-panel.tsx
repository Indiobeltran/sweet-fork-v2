"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LoaderCircle, Mic } from "lucide-react";

import { V4FieldLabel } from "@/components/inquiry/wizard-v4-field";
import { TIME_WINDOW_OPTIONS } from "@/components/inquiry/wizard-v4-helpers";
import { ChoiceChip } from "@/components/inquiry/wizard-v4-steps";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { INQUIRY_FORM_VERSION } from "@/lib/analytics/events";
import { trackAnalyticsEvent } from "@/lib/analytics/client";
import { bakeryAllergenDisclosure } from "@/lib/content/allergen-policy";
import { eventTypeSuggestions } from "@/lib/inquiries/config";
import {
  DESCRIBE_NOTE_MAX_LENGTH,
  DESCRIBE_NOTE_MIN_LENGTH,
  mentionsAllergy,
  pickQuickCheckQuestions,
  type DescribeIntakeFields,
  type QuickCheckQuestion,
} from "@/lib/inquiries/describe-intake";
import type { InquiryCatalogItem } from "@/lib/inquiries/types";
import type { ProductType } from "@/types/domain";

const MAX_READS_PER_VISIT = 3;
// Counted for the life of the page, so going back to step 1 does not reset it.
let readsThisVisit = 0;

const OCCASION_CHIPS = eventTypeSuggestions.slice(0, 6);

const countUnit: Record<ProductType, string> = {
  "custom-cake": "servings",
  "wedding-cake": "servings",
  cupcakes: "cupcakes",
  "sugar-cookies": "cookies",
  macarons: "macarons",
  "diy-kit": "kits",
};

/** Exported so the wizard reports "switched_to_form" from its top choice without naming the event itself. */
export function trackDescribeAssist(
  action: "opened" | "read_ok" | "read_failed" | "applied" | "switched_to_form",
  filled?: number,
) {
  trackAnalyticsEvent("inquiry_assist", {
    assist_action: action,
    form_version: INQUIRY_FORM_VERSION,
    page_path: "/start-order",
    ...(filled === undefined ? {} : { fields_filled: filled }),
  });
}

function formatLongDate(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

type Props = {
  catalog: InquiryCatalogItem[];
  minimumEventDate: string;
  /** Kept by the wizard, so switching to the form and back never loses what was typed. */
  note: string;
  onNoteChange: (note: string) => void;
  /** Fills the form with the checked answers and the note, then moves on. */
  onApply: (fields: DescribeIntakeFields, note: string) => void;
  /** A read that did not work: back to the form, with the note kept for the last step. */
  onUseForm: (note: string, message: string) => void;
};

const READ_FAILED_MESSAGE = "I couldn't read that just now, so let's use the form. Your note is saved.";

export function DescribeIntakePanel({ catalog, minimumEventDate, note, onNoteChange, onApply, onUseForm }: Props) {
  const [isReading, setIsReading] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [fields, setFields] = useState<DescribeIntakeFields | null>(null);
  const [questions, setQuestions] = useState<QuickCheckQuestion[]>([]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const catalogNames = new Map(catalog.map((item) => [item.productType, item.name]));

  useEffect(() => trackDescribeAssist("opened"), []);
  const wasCheckingRef = useRef(false);
  useEffect(() => {
    if (fields) headingRef.current?.focus();
    // "Edit my note" removes the button that had focus, so hand focus to the note box.
    else if (wasCheckingRef.current) document.getElementById("v4-describe-note")?.focus();
    wasCheckingRef.current = Boolean(fields);
  }, [fields]);

  const readNote = async () => {
    const trimmed = note.trim();
    if (trimmed.length < DESCRIBE_NOTE_MIN_LENGTH) {
      setNoteError("Tell me a little more, like what you're celebrating and when.");
      return;
    }
    if (readsThisVisit >= MAX_READS_PER_VISIT) {
      onUseForm(trimmed, "Let's finish with the form. Your note is saved.");
      return;
    }

    readsThisVisit += 1;
    setNoteError("");
    setIsReading(true);
    try {
      const response = await fetch("/api/inquiries/describe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ note: trimmed }),
      });
      const data = response.ok ? ((await response.json()) as { fields?: DescribeIntakeFields; filledCount?: number }) : null;
      const catalogTypes = new Set(catalog.map((item) => item.productType));
      const read = data?.fields ? { ...data.fields, items: data.fields.items.filter((item) => catalogTypes.has(item.productType)) } : null;

      if (!read || !data?.filledCount) {
        trackDescribeAssist("read_failed");
        onUseForm(trimmed, READ_FAILED_MESSAGE);
        return;
      }

      trackDescribeAssist("read_ok", data.filledCount);
      setFields(read);
      setQuestions(pickQuickCheckQuestions(read));
    } catch {
      trackDescribeAssist("read_failed");
      onUseForm(trimmed, READ_FAILED_MESSAGE);
    } finally {
      setIsReading(false);
    }
  };

  const update = (patch: Partial<DescribeIntakeFields>) => setFields((current) => (current ? { ...current, ...patch } : current));

  if (!fields) {
    const remaining = DESCRIBE_NOTE_MAX_LENGTH - note.length;
    return (
      <div className="space-y-3" data-describe-panel="">
        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-describe-note">
            Tell me what you&apos;re planning and I&apos;ll fill in the form for you.
          </V4FieldLabel>
          <Textarea
            id="v4-describe-note"
            value={note}
            maxLength={DESCRIBE_NOTE_MAX_LENGTH}
            onChange={(event) => {
              onNoteChange(event.target.value);
              if (noteError) setNoteError("");
            }}
            placeholder="Example: Birthday cake for 25 on March 14. Strawberry, lots of pink. We'll pick up."
            className="min-h-[132px] text-base"
            aria-required="true"
            aria-invalid={Boolean(noteError)}
            aria-describedby={noteError ? "v4-describe-note-error v4-describe-note-help" : "v4-describe-note-help"}
            disabled={isReading}
          />
          {noteError ? (
            <p id="v4-describe-note-error" className="text-sm font-medium text-rose-700">
              {noteError}
            </p>
          ) : null}
          <div id="v4-describe-note-help" className="space-y-1 text-[13px] leading-5 text-charcoal/70">
            <p className="flex items-start gap-1.5">
              <Mic aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" />
              <span>Or tap the mic on your keyboard and say it.</span>
            </p>
            <p>
              You&apos;ll check it before it&apos;s sent.{" "}
              <Link href="/privacy#describe-note" className="underline underline-offset-4 hover:text-charcoal">
                How your note is handled
              </Link>
              {remaining < 200 ? <span className="ml-1">({remaining} characters left)</span> : null}
            </p>
          </div>
        </div>
        <Button
          type="button"
          onClick={readNote}
          disabled={isReading}
          aria-busy={isReading || undefined}
          icon={isReading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : undefined}
          className="min-h-[48px] w-full sm:w-auto"
        >
          {isReading ? "Reading your note..." : "Fill in my form"}
        </Button>
        <p role="status" className="sr-only">
          {isReading ? "Reading your note." : ""}
        </p>
      </div>
    );
  }

  const caught = [
    ...fields.items.map((item) => ({
      label: catalogNames.get(item.productType) ?? item.productType,
      value: [item.count ? `${item.count} ${countUnit[item.productType]}` : "", item.flavors.join(", ")].filter(Boolean).join(" · "),
    })),
    { label: "Occasion", value: fields.eventType ?? "" },
    { label: "Guests", value: fields.guestCount ? `About ${fields.guestCount}` : "" },
    ...(questions.includes("fulfillment")
      ? []
      : [
          fields.fulfillmentMethod === "delivery"
            ? { label: "Delivery", value: fields.deliveryZip ? `To ${fields.deliveryZip}` : "Yes" }
            : { label: "Pickup", value: fields.fulfillmentMethod === "pickup" ? "In Centerville" : "" },
        ]),
    { label: "Venue", value: fields.venueAddress ?? "" },
    { label: "Time of day", value: TIME_WINDOW_OPTIONS.find((option) => option.value === fields.timeWindow)?.label ?? "" },
    { label: "Colors", value: fields.colorPalette ?? "" },
    { label: "Theme", value: fields.inspirationText ?? "" },
    { label: "Allergies", value: fields.allergyNotes ?? "" },
  ].filter((row) => row.label && row.value);
  const showAllergen = Boolean(fields.allergyNotes) || mentionsAllergy(note);

  return (
    <div className="space-y-4 sm:space-y-5" data-describe-check="">
      <div>
        <h3 ref={headingRef} tabIndex={-1} className="font-serif text-xl leading-tight text-charcoal outline-none sm:text-2xl">
          Did I get this right?
        </h3>
      </div>

      {caught.length > 0 ? (
        <dl className="divide-y divide-charcoal/8 rounded-[1.35rem] border border-charcoal/10 bg-white px-4">
          {caught.map((row, index) => (
            <div key={`${row.label}-${index}`} className="flex gap-3 py-2.5 text-sm leading-6">
              <dt className="w-28 shrink-0 text-charcoal/65">{row.label}</dt>
              <dd className="min-w-0 text-charcoal">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="space-y-1.5">
        <V4FieldLabel htmlFor="v4-describe-date" required>
          {fields.eventDate ? "Your date" : "What's the date?"}
        </V4FieldLabel>
        <Input
          id="v4-describe-date"
          type="date"
          min={minimumEventDate}
          value={fields.eventDate ?? ""}
          onChange={(event) => update({ eventDate: event.target.value || undefined })}
          className="text-base"
          aria-describedby={fields.eventDate ? "v4-describe-date-long" : undefined}
        />
        {fields.eventDate ? (
          <p id="v4-describe-date-long" className="text-[13px] leading-5 text-charcoal/70">
            {formatLongDate(fields.eventDate)}
          </p>
        ) : null}
      </div>

      {questions.includes("desserts") ? (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-charcoal">Which desserts should I quote?</legend>
          <div className="flex flex-wrap gap-2">
            {catalog.map((item) => {
              const active = fields.items.some((entry) => entry.productType === item.productType);
              return (
                <ChoiceChip
                  key={item.productType}
                  active={active}
                  onClick={() =>
                    update({
                      items: active
                        ? fields.items.filter((entry) => entry.productType !== item.productType)
                        : [...fields.items, { productType: item.productType, flavors: [] }],
                    })
                  }
                >
                  {item.name}
                </ChoiceChip>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      {questions.includes("fulfillment") ? (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-charcoal">Pickup or delivery?</legend>
          <div className="flex flex-wrap gap-2">
            <ChoiceChip active={fields.fulfillmentMethod === "pickup"} onClick={() => update({ fulfillmentMethod: "pickup" })}>
              Pickup in Centerville
            </ChoiceChip>
            <ChoiceChip active={fields.fulfillmentMethod === "delivery"} onClick={() => update({ fulfillmentMethod: "delivery" })}>
              Delivery
            </ChoiceChip>
          </div>
          {fields.fulfillmentMethod === "delivery" ? (
            <div className="max-w-[12rem] space-y-1.5 pt-1">
              <V4FieldLabel htmlFor="v4-describe-zip">Delivery ZIP</V4FieldLabel>
              <Input
                id="v4-describe-zip"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={5}
                value={fields.deliveryZip ?? ""}
                onChange={(event) => update({ deliveryZip: event.target.value.replace(/\D/g, "").slice(0, 5) || undefined })}
                className="text-base"
              />
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {questions.includes("occasion") ? (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-charcoal">What are we celebrating?</legend>
          <div className="flex flex-wrap gap-2">
            {OCCASION_CHIPS.map((occasion) => (
              <ChoiceChip key={occasion} active={fields.eventType === occasion} onClick={() => update({ eventType: occasion })}>
                {occasion}
              </ChoiceChip>
            ))}
          </div>
        </fieldset>
      ) : null}

      {questions.includes("flavors") && fields.items[0] ? (
        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-describe-flavors" optional>
            Any flavors in mind? (optional)
          </V4FieldLabel>
          <Input
            id="v4-describe-flavors"
            maxLength={120}
            value={fields.items[0].flavors.join(", ")}
            onChange={(event) =>
              update({ items: [{ ...fields.items[0], flavors: event.target.value ? [event.target.value] : [] }] })
            }
            placeholder="Vanilla, chocolate, lemon..."
            className="text-base"
          />
        </div>
      ) : null}

      {questions.includes("time") ? (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-charcoal">
            Best time of day? <span className="font-normal text-charcoal/60">(optional)</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {TIME_WINDOW_OPTIONS.map((option) => (
              <ChoiceChip
                key={option.value}
                active={fields.timeWindow === option.value}
                onClick={() => update({ timeWindow: fields.timeWindow === option.value ? undefined : option.value })}
              >
                {/* "Morning (9 a.m. to 12 p.m.)" → "Morning": the Review step shows the hours. */}
                {option.label.split(" (")[0]}
              </ChoiceChip>
            ))}
          </div>
        </fieldset>
      ) : null}

      {showAllergen ? (
        <p
          data-describe-allergen=""
          className="rounded-[1.1rem] border border-charcoal/10 bg-cream/55 px-3.5 py-2.5 text-[13px] leading-5 text-charcoal/75 sm:text-sm sm:leading-6"
        >
          {bakeryAllergenDisclosure}
        </p>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button
          type="button"
          onClick={() => {
            trackDescribeAssist("applied", fields.items.length);
            onApply(fields, note.trim());
          }}
          className="min-h-[48px] w-full sm:w-auto"
        >
          Looks right
        </Button>
        <button
          type="button"
          onClick={() => setFields(null)}
          className="min-h-[44px] rounded-full px-3 text-sm text-charcoal/70 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
        >
          Edit my note
        </button>
      </div>
    </div>
  );
}
