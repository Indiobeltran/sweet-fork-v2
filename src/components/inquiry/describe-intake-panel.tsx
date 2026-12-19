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

function track(action: "opened" | "read_ok" | "read_failed" | "applied" | "switched_to_form", filled?: number) {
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
  /** Fills the form with the checked answers and the note, then moves on. */
  onApply: (fields: DescribeIntakeFields, note: string) => void;
  /** Back to the step-by-step form, keeping whatever the customer wrote. */
  onUseForm: (note: string, message?: string) => void;
};

export function DescribeIntakePanel({ catalog, minimumEventDate, onApply, onUseForm }: Props) {
  const [note, setNote] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [fields, setFields] = useState<DescribeIntakeFields | null>(null);
  const [questions, setQuestions] = useState<QuickCheckQuestion[]>([]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const catalogNames = new Map(catalog.map((item) => [item.productType, item.name]));

  useEffect(() => track("opened"), []);
  useEffect(() => {
    if (fields) headingRef.current?.focus();
  }, [fields]);

  const readNote = async () => {
    const trimmed = note.trim();
    if (trimmed.length < DESCRIBE_NOTE_MIN_LENGTH) {
      setNoteError("Tell me a little more, like what you're celebrating and when.");
      return;
    }
    if (readsThisVisit >= MAX_READS_PER_VISIT) {
      onUseForm(trimmed, "Let's finish this one step by step. I kept your note for the last step.");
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
        track("read_failed");
        onUseForm(trimmed, "I couldn't sort that one just now, so let's go step by step. Your note is saved for the last step.");
        return;
      }

      track("read_ok", data.filledCount);
      setFields(read);
      setQuestions(pickQuickCheckQuestions(read));
    } catch {
      track("read_failed");
      onUseForm(trimmed, "I couldn't sort that one just now, so let's go step by step. Your note is saved for the last step.");
    } finally {
      setIsReading(false);
    }
  };

  const update = (patch: Partial<DescribeIntakeFields>) => setFields((current) => (current ? { ...current, ...patch } : current));

  if (!fields) {
    const remaining = DESCRIBE_NOTE_MAX_LENGTH - note.length;
    return (
      <div className="space-y-3 sm:space-y-4" data-describe-panel="">
        <p className="text-[13px] leading-[1.35] text-charcoal/70 sm:text-sm sm:leading-6">
          Write it the way you&apos;d text a friend: what you&apos;re celebrating, the date, about how many people, and
          anything you&apos;re dreaming of. I&apos;ll sort it into the form so you can check it before sending.
        </p>
        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-describe-note" required>
            Your event, in your own words
          </V4FieldLabel>
          <Textarea
            id="v4-describe-note"
            value={note}
            maxLength={DESCRIBE_NOTE_MAX_LENGTH}
            onChange={(event) => {
              setNote(event.target.value);
              if (noteError) setNoteError("");
            }}
            placeholder="Example: A birthday cake for my daughter's 8th on the 14th, about 25 people. She loves strawberry and anything pink. We'll pick it up."
            className="min-h-[168px] text-base"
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
          <div id="v4-describe-note-help" className="space-y-1.5 text-[13px] leading-5 text-charcoal/70">
            <p className="flex items-start gap-1.5">
              <Mic aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" />
              <span>Rather talk? Tap the microphone on your phone&apos;s keyboard and say it out loud.</span>
            </p>
            <p>
              A helper sorts your note into the form, and nothing is sent to me until you review it.{" "}
              <Link href="/privacy#describe-note" className="underline underline-offset-4 hover:text-charcoal">
                How your note is handled
              </Link>
              {remaining < 200 ? <span className="ml-1">({remaining} characters left)</span> : null}
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button
            type="button"
            onClick={readNote}
            disabled={isReading}
            aria-busy={isReading || undefined}
            icon={isReading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : undefined}
            className="min-h-[48px]"
          >
            {isReading ? "Reading your note..." : "Sort my note"}
          </Button>
          <button
            type="button"
            onClick={() => {
              track("switched_to_form");
              onUseForm(note.trim());
            }}
            disabled={isReading}
            className="min-h-[44px] rounded-full px-3 text-sm text-charcoal/70 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
          >
            I&apos;d rather go step by step
          </button>
        </div>
        <p role="status" className="sr-only">
          {isReading ? "Reading your note." : ""}
        </p>
      </div>
    );
  }

  const fulfillmentLabel =
    fields.fulfillmentMethod === "delivery"
      ? `Delivery${fields.deliveryZip ? ` to ${fields.deliveryZip}` : ""}`
      : fields.fulfillmentMethod === "pickup"
        ? "Pickup in Centerville"
        : "";
  const caught = [
    ...fields.items.map((item) => ({
      label: catalogNames.get(item.productType) ?? item.productType,
      value: [item.count ? `${item.count} ${countUnit[item.productType]}` : "", item.flavors.join(", ")].filter(Boolean).join(" · "),
    })),
    { label: "Occasion", value: fields.eventType ?? "" },
    { label: "Guests", value: fields.guestCount ? `About ${fields.guestCount}` : "" },
    { label: questions.includes("fulfillment") ? "" : "Getting it", value: fulfillmentLabel },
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
          Here&apos;s what I caught
        </h3>
        <p className="mt-1 text-[13px] leading-5 text-charcoal/70 sm:text-sm sm:leading-6">
          Check it over. You&apos;ll see everything again before you send.
        </p>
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
            What time of day works best? <span className="font-normal text-charcoal/60">(optional)</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {TIME_WINDOW_OPTIONS.map((option) => (
              <ChoiceChip
                key={option.value}
                active={fields.timeWindow === option.value}
                onClick={() => update({ timeWindow: fields.timeWindow === option.value ? undefined : option.value })}
              >
                {option.label}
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
            track("applied", fields.items.length);
            onApply(fields, note.trim());
          }}
          className="min-h-[48px]"
        >
          Looks right, keep going
        </Button>
        <button
          type="button"
          onClick={() => {
            track("switched_to_form");
            onUseForm(note.trim());
          }}
          className="min-h-[44px] rounded-full px-3 text-sm text-charcoal/70 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
        >
          Fill in the form instead
        </button>
      </div>
    </div>
  );
}
