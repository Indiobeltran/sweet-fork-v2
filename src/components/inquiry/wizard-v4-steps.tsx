"use client";

import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type FocusEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Minus,
  Plus,
  Sparkles,
} from "lucide-react";

import { ColorPaletteSelectorV4 } from "@/components/inquiry/wizard-v4-palette";
import {
  MAX_ALLERGY_NOTES_LENGTH,
  MAX_FLAVOR_NOTES_LENGTH,
  MAX_VENUE_ADDRESS_LENGTH,
  TIME_WINDOW_OPTIONS,
  formatV4CakeDetails,
  getAdditionalNotesRemainingLength,
  getLeadTimeNotice,
  getV4BudgetGuidance,
  getV4DessertCardDetails,
  getV4FlavorChipsForProduct,
  parseFlavorNotes,
  serializeFlavorNotes,
  type TimeWindowValue,
  type WizardV4Logistics,
} from "@/components/inquiry/wizard-v4-helpers";
import {
  formatSelectedItemSummary,
  getDescribedBy,
  getErrorDescriptionId,
  getFieldErrorClass,
  type ErrorMap,
} from "@/components/inquiry/wizard-helpers";
import { StatRow } from "@/components/inquiry/wizard-ui";
import {
  V4FieldLabel,
  V4InlineError,
} from "@/components/inquiry/wizard-v4-field";
import { bakeryAllergenDisclosure } from "@/lib/content/allergen-policy";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  budgetFlexibilityOptions,
  budgetRangeOptions,
  cakeShapeOptions,
  eventTypeSuggestions,
  getBudgetFlexibilityLabel,
  getBudgetRangeLabel,
  getV4ProductName,
  icingStyleOptions,
  type InquiryFeatureFlags,
  type InquiryWizardV4StepId,
} from "@/lib/inquiries/config";
import type { InquiryCatalogItem } from "@/lib/inquiries/types";
import { cn, formatDate } from "@/lib/utils";
import type { InquiryFormValues } from "@/lib/validations/inquiry";
import {
  MAX_COLOR_PALETTE_LENGTH,
  MAX_INSPIRATION_NOTES_LENGTH,
  MAX_ITEM_COLOR_PALETTE_LENGTH,
  MAX_ORDER_ITEM_COUNT,
} from "@/lib/validations/inquiry-limits";
import {
  MAX_INSPIRATION_LINKS,
  MAX_INSPIRATION_LINKS_TEXT_LENGTH,
  getInvalidInspirationLinkIndex,
  normalizeInspirationLinks,
} from "@/lib/validations/inspiration-links";
import type {
  FulfillmentMethod,
  InquiryProductItem,
  ProductType,
} from "@/types/domain";

const EVENT_TYPE_CHIPS = eventTypeSuggestions.slice(0, 6);

// Presets record exactly what the chip says, so the review and the quote show the same number.
const CUSTOM_CAKE_SERVING_PRESETS = [
  { label: "10", value: 10 },
  { label: "20", value: 20 },
  { label: "30", value: 30 },
  { label: "50", value: 50 },
] as const;

const DOZEN_COUNT_PRESETS = [12, 24, 36, 48] as const;

const HOW_DID_YOU_HEAR_CHIPS = [
  "Instagram",
  "Google",
  "Facebook",
  "Friend or family",
  "Venue or planner",
  "I've ordered before",
] as const;

const PREFERRED_CONTACT_OPTIONS = [
  { value: "text", label: "Text" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone call" },
] as const;

export function parseNumericTextInput(raw: string): number | undefined {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 0) {
    return undefined;
  }

  const parsed = Number(digits);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isCountInRange(value: number | undefined, minimum: number): boolean {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= MAX_ORDER_ITEM_COUNT
  );
}

export function isV4OrderItemReady(item: InquiryProductItem): boolean {
  switch (item.productType) {
    case "custom-cake":
      return isCountInRange(item.servings, 1);
    case "wedding-cake":
      return isCountInRange(item.weddingServings ?? item.servings, 1);
    case "cupcakes":
      return isCountInRange(item.cupcakeCount, 12);
    case "sugar-cookies":
      return isCountInRange(item.cookieCount, 12);
    case "macarons":
      return isCountInRange(item.macaronCount, 12);
    case "diy-kit":
      return isCountInRange(item.kitCount, 1);
    default:
      return true;
  }
}

export function ChoiceChip({
  active,
  children,
  onClick,
  buttonRef,
  className,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  buttonRef?: (element: HTMLElement | null) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      ref={buttonRef}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-[44px] items-center justify-center rounded-full border px-4 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60",
        active
          ? "border-charcoal bg-charcoal text-ivory shadow-soft"
          : "border-charcoal/14 bg-white text-charcoal hover:border-charcoal/32 hover:bg-cream/40",
        className,
      )}
    >
      {active ? (
        <Check className="-ml-1 mr-1.5 h-4 w-4 shrink-0" aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
}

function DisclosureButton({
  open,
  label,
  onToggle,
  controlsId,
}: {
  open: boolean;
  label: string;
  onToggle: () => void;
  controlsId: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controlsId}
      onClick={onToggle}
      className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-charcoal/12 bg-cream/45 px-4 py-2 text-sm font-medium text-charcoal transition hover:border-charcoal/28 hover:bg-cream/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
    >
      <span aria-hidden="true">{open ? "−" : "+"}</span>
      <span>{label.replace(/^\+\s*/, "")}</span>
    </button>
  );
}

function countValidInspirationLinks(links: string[]): number {
  return normalizeInspirationLinks(links).filter(
    (link) => getInvalidInspirationLinkIndex([link]) === -1,
  ).length;
}

// The allergy note is stored on one line (it becomes one line of the request), so line breaks
// typed or pasted here are turned into spaces as the customer types.
function toSingleLine(value: string): string {
  return value.replace(/[ \t]*[\r\n]+[ \t]*/g, " ");
}

function AutoGrowTextarea({
  value,
  onValueChange,
  className,
  ...props
}: Omit<ComponentProps<typeof Textarea>, "onChange" | "rows" | "value"> & {
  value: string;
  onValueChange: (value: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) {
      return;
    }
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);

  return (
    <Textarea
      {...props}
      ref={textareaRef}
      rows={3}
      value={value}
      onChange={(event) => onValueChange(toSingleLine(event.target.value))}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
        }
      }}
      className={cn(
        "min-h-[88px] resize-none overflow-hidden scroll-mb-28 text-base leading-6",
        className,
      )}
    />
  );
}

function formatTimeWindowLabel(value: TimeWindowValue | undefined): string | null {
  if (!value) {
    return null;
  }

  return (
    TIME_WINDOW_OPTIONS.find((option) => option.value === value)?.label ?? null
  );
}

function formatAllergySummary(logistics: WizardV4Logistics): string | null {
  const note = logistics.allergyNotes?.trim();
  return note ? note : null;
}

type RegisterFieldRef = (key: string) => (element: HTMLElement | null) => void;

export function SelectDessertsStepV4({
  catalog,
  selectedProductTypes,
  onToggleProduct,
  errors,
  registerFieldRef,
}: {
  catalog: InquiryCatalogItem[];
  selectedProductTypes: Set<ProductType>;
  onToggleProduct: (productType: ProductType) => void;
  errors: ErrorMap;
  registerFieldRef: RegisterFieldRef;
}) {
  return (
    <div className="space-y-3 sm:space-y-5">
      {/* The error takes the intro's place (same box), so it is visible right above the cards
          after a failed Continue and nothing on the page moves. */}
      <div className="grid">
        <p
          className={cn(
            "text-[13px] leading-[1.35] text-charcoal/70 [grid-area:1/1] sm:text-sm sm:leading-6",
            errors.orderItems && "invisible",
          )}
          aria-hidden={errors.orderItems ? true : undefined}
        >
          Pick everything you&apos;d like quoted. One request can cover your whole dessert table.
        </p>
        {errors.orderItems ? (
          <p
            id={getErrorDescriptionId("orderItems")}
            className="self-center text-sm font-medium leading-5 text-rose-700 [grid-area:1/1]"
          >
            {errors.orderItems}
          </p>
        ) : null}
      </div>

      <div
        role="group"
        aria-label="Dessert selections"
        aria-describedby={
          errors.orderItems ? getErrorDescriptionId("orderItems") : undefined
        }
        className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3"
      >
        {catalog.map((item, index) => {
          const selected = selectedProductTypes.has(item.productType);
          const details = getV4DessertCardDetails(item.productType, item);

          return (
            <button
              key={item.productType}
              type="button"
              ref={index === 0 ? registerFieldRef("orderItems") : undefined}
              aria-pressed={selected}
              onClick={() => onToggleProduct(item.productType)}
              className={cn(
                "group flex min-h-[88px] w-full flex-col justify-between rounded-[1.35rem] border px-4 py-3.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60",
                selected
                  ? "border-charcoal bg-charcoal text-ivory shadow-soft"
                  : "border-charcoal/12 bg-white text-charcoal hover:border-charcoal/32 hover:bg-cream/35",
              )}
            >
              <div className="flex w-full items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="font-serif text-[1.25rem] font-medium leading-tight tracking-[-0.02em]">
                    {details.title}
                  </span>
                  {details.priceLine ? (
                    <p
                      className={cn(
                        "mt-1 text-sm font-medium",
                        selected ? "text-gold" : "text-charcoal/85",
                      )}
                    >
                      {details.priceLine}
                    </p>
                  ) : null}
                </div>
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition",
                    selected
                      ? "border-gold bg-gold text-charcoal"
                      : "border-charcoal/20 bg-cream/40 text-transparent group-hover:border-charcoal/35",
                  )}
                >
                  <Check className="h-3.5 w-3.5" />
                </span>
              </div>

              <div
                className={cn(
                  "mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] leading-5",
                  selected ? "text-ivory/75" : "text-charcoal/62",
                )}
              >
                {details.detailLines.map((line, lineIndex) => (
                  <span key={line} className="inline-flex items-center gap-x-2">
                    {lineIndex > 0 ? <span aria-hidden="true">·</span> : null}
                    <span>{line}</span>
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>

      <p className="text-[13px] leading-5 text-charcoal/62">
        Starting prices. Orders need at least 2 weeks notice, and wedding cakes 4 to 6
        weeks. Your quote reflects servings, design, and delivery.
      </p>
    </div>
  );
}

export function EventDetailsStepV4({
  values,
  logistics,
  catalogMap,
  minimumEventDate,
  errors,
  registerFieldRef,
  onFieldChange,
  onFulfillmentMethodChange,
  onLogisticsChange,
  onBlurValidate,
}: {
  values: InquiryFormValues;
  logistics: WizardV4Logistics;
  catalogMap: Partial<Record<ProductType, InquiryCatalogItem>>;
  minimumEventDate: string;
  errors: ErrorMap;
  registerFieldRef: RegisterFieldRef;
  onFieldChange: <Key extends keyof InquiryFormValues>(
    key: Key,
    value: InquiryFormValues[Key],
  ) => void;
  onFulfillmentMethodChange: (method: FulfillmentMethod) => void;
  onLogisticsChange: (patch: Partial<WizardV4Logistics>) => void;
  onBlurValidate: (event?: FocusEvent<HTMLElement>) => void;
}) {
  const isPresetEventType = (EVENT_TYPE_CHIPS as readonly string[]).includes(
    values.eventType,
  );
  const [otherEventSelected, setOtherEventSelected] = useState(
    () => Boolean(values.eventType) && !isPresetEventType,
  );
  const showOtherEventInput =
    otherEventSelected || (Boolean(values.eventType) && !isPresetEventType);

  useEffect(() => {
    if (!values.eventType) {
      return;
    }

    if (isPresetEventType && otherEventSelected) {
      setOtherEventSelected(false);
    }
  }, [isPresetEventType, otherEventSelected, values.eventType]);

  const leadTimeNotice = getLeadTimeNotice(values.eventDate, values.orderItems);
  const budgetGuidance = getV4BudgetGuidance(
    values.orderItems,
    values.budgetRange,
    catalogMap,
  );

  return (
    <div className="space-y-6 sm:space-y-7">
      <p className="text-[13px] leading-[1.35] text-charcoal/70 sm:text-sm sm:leading-6">
        Your date and guest count shape the quote.
      </p>

      {/* What are you celebrating? */}
      <div className="space-y-2.5">
        <V4FieldLabel id="v4-event-type-label" required>
          What are you celebrating?
        </V4FieldLabel>
        <div
          role="group"
          aria-labelledby="v4-event-type-label"
          aria-describedby={
            errors.eventType ? getErrorDescriptionId("eventType") : undefined
          }
          className="flex flex-wrap gap-2"
        >
          {EVENT_TYPE_CHIPS.map((suggestion, index) => {
            const active =
              !otherEventSelected && values.eventType === suggestion;

            return (
              <ChoiceChip
                key={suggestion}
                active={active}
                buttonRef={
                  index === 0 && !showOtherEventInput
                    ? registerFieldRef("eventType")
                    : undefined
                }
                onClick={() => {
                  setOtherEventSelected(false);
                  onFieldChange("eventType", suggestion);
                }}
              >
                {suggestion}
              </ChoiceChip>
            );
          })}
          <ChoiceChip
            active={showOtherEventInput}
            onClick={() => {
              setOtherEventSelected(true);
              if (isPresetEventType) {
                onFieldChange("eventType", "");
              }
            }}
          >
            Other
          </ChoiceChip>
        </div>

        {showOtherEventInput ? (
          <div className="pt-1">
            <Input
              id="v4-event-type-other"
              ref={registerFieldRef("eventType")}
              type="text"
              value={values.eventType}
              maxLength={80}
              onChange={(event) => onFieldChange("eventType", event.target.value)}
              onBlur={onBlurValidate}
              placeholder="Graduation, retirement, holiday party..."
              className={cn(
                "scroll-mb-28 text-base",
                getFieldErrorClass(errors.eventType),
              )}
              required
              aria-required="true"
              aria-label="What are you celebrating?"
              aria-invalid={Boolean(errors.eventType)}
              aria-describedby={
                errors.eventType ? getErrorDescriptionId("eventType") : undefined
              }
            />
          </div>
        ) : null}

        <V4InlineError
          id={getErrorDescriptionId("eventType")}
          message={errors.eventType}
        />
      </div>

      {/* Event date + Guest count */}
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-event-date" required>
            Event date
          </V4FieldLabel>
          <Input
            id="v4-event-date"
            ref={registerFieldRef("eventDate")}
            type="date"
            min={minimumEventDate}
            value={values.eventDate}
            onChange={(event) => onFieldChange("eventDate", event.target.value)}
            onBlur={onBlurValidate}
            className={cn(
              "scroll-mb-28 text-base",
              getFieldErrorClass(errors.eventDate),
            )}
            required
            aria-required="true"
            aria-invalid={Boolean(errors.eventDate)}
            aria-describedby={
              errors.eventDate ? getErrorDescriptionId("eventDate") : undefined
            }
          />
          <V4InlineError
            id={getErrorDescriptionId("eventDate")}
            message={errors.eventDate}
          />
        </div>

        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-guest-count">
            How many guests? (optional)
          </V4FieldLabel>
          <Input
            id="v4-guest-count"
            ref={registerFieldRef("guestCount")}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={values.guestCount === undefined ? "" : String(values.guestCount)}
            onChange={(event) =>
              onFieldChange(
                "guestCount",
                parseNumericTextInput(event.target.value),
              )
            }
            onBlur={onBlurValidate}
            placeholder="About how many people?"
            className={cn(
              "scroll-mb-28 text-base",
              getFieldErrorClass(errors.guestCount),
            )}
            aria-invalid={Boolean(errors.guestCount)}
            aria-describedby={
              errors.guestCount ? getErrorDescriptionId("guestCount") : undefined
            }
          />
          <V4InlineError
            id={getErrorDescriptionId("guestCount")}
            message={errors.guestCount}
          />
        </div>
      </div>

      {leadTimeNotice ? (
        <div
          role="status"
          className="rounded-[1.25rem] border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-sm leading-6 text-amber-950"
        >
          <p>{leadTimeNotice.primaryMessage}</p>
          {leadTimeNotice.urgentLine ? (
            <p className="mt-1.5 font-medium">{leadTimeNotice.urgentLine}</p>
          ) : null}
        </div>
      ) : null}

      {/* Pickup or delivery */}
      <div className="space-y-3">
        <V4FieldLabel id="v4-fulfillment-label">Pickup or delivery</V4FieldLabel>
        <p
          id="v4-fulfillment-help"
          className="text-[13px] leading-5 text-charcoal/65 sm:text-sm sm:leading-6"
        >
          Pickup is in Centerville, with details shared after booking. I deliver across
          Davis County, Salt Lake County, and nearby Weber County.
        </p>
        <div
          role="group"
          aria-labelledby="v4-fulfillment-label"
          aria-describedby="v4-fulfillment-help"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        >
          {(
            [
              { value: "pickup", label: "Pickup in Centerville" },
              { value: "delivery", label: "Delivery (quoted by distance)" },
            ] as const
          ).map((option, index) => {
            const active = values.fulfillmentMethod === option.value;
            return (
              <button
                key={option.value}
                type="button"
                ref={
                  index === 0
                    ? registerFieldRef("fulfillmentMethod")
                    : undefined
                }
                aria-pressed={active}
                onClick={() => onFulfillmentMethodChange(option.value)}
                className={cn(
                  "flex min-h-[48px] items-center justify-between gap-3 rounded-[1.25rem] border px-4 py-3 text-left text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60",
                  active
                    ? "border-charcoal bg-charcoal text-ivory shadow-soft"
                    : "border-charcoal/14 bg-white text-charcoal hover:border-charcoal/32 hover:bg-cream/35",
                )}
              >
                <span>{option.label}</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                    active
                      ? "border-gold bg-gold text-charcoal"
                      : "border-charcoal/20 text-transparent",
                  )}
                >
                  <Check className="h-3 w-3" />
                </span>
              </button>
            );
          })}
        </div>

        {values.fulfillmentMethod === "delivery" ? (
          <div className="grid gap-4 rounded-[1.4rem] border border-charcoal/10 bg-cream/45 p-4 sm:grid-cols-[0.42fr_0.58fr]">
            <div className="space-y-1.5">
              <V4FieldLabel htmlFor="v4-delivery-zip" required>
                Delivery ZIP
              </V4FieldLabel>
              <Input
                id="v4-delivery-zip"
                ref={registerFieldRef("deliveryZip")}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="postal-code"
                maxLength={10}
                value={values.deliveryZip ?? ""}
                onChange={(event) => {
                  const cleaned = event.target.value.replace(/[^\d-]/g, "");
                  onFieldChange("deliveryZip", cleaned || undefined);
                }}
                onBlur={onBlurValidate}
                placeholder="84014"
                className={cn(
                  "scroll-mb-28 text-base",
                  getFieldErrorClass(errors.deliveryZip),
                )}
                required
                aria-required="true"
                aria-invalid={Boolean(errors.deliveryZip)}
                aria-describedby={
                  errors.deliveryZip
                    ? getErrorDescriptionId("deliveryZip")
                    : undefined
                }
              />
              <V4InlineError
                id={getErrorDescriptionId("deliveryZip")}
                message={errors.deliveryZip}
              />
            </div>

            <div className="space-y-1.5">
              <V4FieldLabel htmlFor="v4-venue-address">
                Delivery address or venue (optional)
              </V4FieldLabel>
              <Input
                id="v4-venue-address"
                type="text"
                value={logistics.venueAddress ?? ""}
                maxLength={MAX_VENUE_ADDRESS_LENGTH}
                autoComplete="street-address"
                autoCapitalize="words"
                onChange={(event) =>
                  onLogisticsChange({
                    venueAddress: event.target.value || undefined,
                  })
                }
                placeholder="Venue name or street address"
                className="scroll-mb-28 text-base"
                aria-describedby="v4-venue-address-help"
              />
              <p
                id="v4-venue-address-help"
                className="text-[13px] leading-5 text-charcoal/62"
              >
                A venue name, street address, or city is enough for a first quote.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      {/* Budget comfort range */}
      <div className="space-y-2.5">
        <V4FieldLabel id="v4-budget-range-label">
          Budget comfort range
        </V4FieldLabel>
        <p
          id="v4-budget-range-help"
          className="text-[13px] leading-5 text-charcoal/65 sm:text-sm sm:leading-6"
        >
          {budgetGuidance.startingPricesLine
            ? `${budgetGuidance.startingPricesLine} `
            : null}
          Pick what feels comfortable. Not sure is fine, I&apos;ll guide you.
        </p>
        <div
          role="group"
          aria-labelledby="v4-budget-range-label"
          aria-describedby={getDescribedBy(
            "v4-budget-range-help",
            budgetGuidance.belowRangeNote && "v4-budget-range-note",
            errors.budgetRange && getErrorDescriptionId("budgetRange"),
          )}
          className="flex flex-wrap gap-2"
        >
          {budgetRangeOptions.map((option, index) => (
            <ChoiceChip
              key={option.value}
              active={values.budgetRange === option.value}
              buttonRef={
                index === 0 ? registerFieldRef("budgetRange") : undefined
              }
              onClick={() => onFieldChange("budgetRange", option.value)}
            >
              {option.label}
            </ChoiceChip>
          ))}
        </div>
        <div aria-live="polite">
          {budgetGuidance.belowRangeNote ? (
            <p
              id="v4-budget-range-note"
              className="rounded-[1rem] border border-gold/35 bg-cream/60 px-3.5 py-2.5 text-[13px] leading-5 text-charcoal/80 sm:text-sm sm:leading-6"
            >
              {budgetGuidance.belowRangeNote}
            </p>
          ) : null}
        </div>
        <V4InlineError
          id={getErrorDescriptionId("budgetRange")}
          message={errors.budgetRange}
        />
      </div>

      {/* Budget flexibility — compact row of 3 directly under budget range */}
      <div className="space-y-2">
        <V4FieldLabel id="v4-budget-flexibility-label">
          Budget flexibility
        </V4FieldLabel>
        <div
          role="group"
          aria-labelledby="v4-budget-flexibility-label"
          aria-describedby={
            errors.budgetFlexibility
              ? getErrorDescriptionId("budgetFlexibility")
              : undefined
          }
          className="grid grid-cols-1 gap-2 sm:grid-cols-3"
        >
          {budgetFlexibilityOptions.map((option, index) => {
            const active = values.budgetFlexibility === option.value;

            return (
              <button
                key={option.value}
                type="button"
                ref={
                  index === 0
                    ? registerFieldRef("budgetFlexibility")
                    : undefined
                }
                aria-pressed={active}
                onClick={() => onFieldChange("budgetFlexibility", option.value)}
                className={cn(
                  "flex min-h-[44px] items-start justify-between gap-2 rounded-[1.15rem] border px-3.5 py-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60",
                  active
                    ? "border-charcoal bg-charcoal text-ivory shadow-soft"
                    : "border-charcoal/14 bg-white text-charcoal hover:border-charcoal/32 hover:bg-cream/35",
                )}
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium leading-snug">
                    {option.label}
                  </span>
                  <span
                    className={cn(
                      "mt-0.5 text-[13px] leading-5",
                      active ? "text-ivory/80" : "text-charcoal/65",
                    )}
                  >
                    {option.note}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                    active
                      ? "border-gold bg-gold text-charcoal"
                      : "border-charcoal/20 text-transparent",
                  )}
                >
                  <Check className="h-3 w-3" />
                </span>
              </button>
            );
          })}
        </div>
        <V4InlineError
          id={getErrorDescriptionId("budgetFlexibility")}
          message={errors.budgetFlexibility}
        />
      </div>

      {/* Preferred pickup or delivery time */}
      <div className="space-y-2.5">
        <V4FieldLabel id="v4-time-window-label">
          Preferred pickup or delivery time (optional)
        </V4FieldLabel>
        <p
          id="v4-time-window-help"
          className="text-[13px] leading-5 text-charcoal/65 sm:text-sm sm:leading-6"
        >
          An approximate window helps me plan pickup or delivery. You can change
          this later.
        </p>
        <div
          role="group"
          aria-labelledby="v4-time-window-label"
          aria-describedby="v4-time-window-help"
          className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
        >
          {TIME_WINDOW_OPTIONS.map((option) => {
            const active = logistics.timeWindow === option.value;
            return (
              <ChoiceChip
                key={option.value}
                active={active}
                onClick={() =>
                  onLogisticsChange({
                    timeWindow: active ? undefined : option.value,
                  })
                }
                className="w-full px-3 sm:w-auto sm:px-4"
              >
                {option.label}
              </ChoiceChip>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CustomizeItemSectionV4({
  item,
  itemIndex,
  catalogItem,
  expanded,
  onToggleExpand,
  isSmartDefaulted,
  errors,
  registerFieldRef,
  onUpdateItem,
  onManualCountEdit,
  onBlurValidate,
  resetEpoch,
}: {
  item: InquiryProductItem;
  itemIndex: number;
  catalogItem?: InquiryCatalogItem;
  expanded: boolean;
  onToggleExpand: () => void;
  isSmartDefaulted: boolean;
  errors: ErrorMap;
  registerFieldRef: RegisterFieldRef;
  onUpdateItem: (
    productType: ProductType,
    patch: Partial<InquiryProductItem>,
  ) => void;
  onManualCountEdit: (productType: ProductType) => void;
  onBlurValidate: (event?: FocusEvent<HTMLElement>) => void;
  resetEpoch: number;
}) {
  const productLabel = getV4ProductName(item.productType, catalogItem?.name);
  const isCake =
    item.productType === "custom-cake" || item.productType === "wedding-cake";
  const weddingStartingAmount =
    item.productType === "wedding-cake"
      ? getV4DessertCardDetails("wedding-cake", catalogItem).startingAmount
      : undefined;
  const prefix = `orderItems.${itemIndex}`;
  const ready = isV4OrderItemReady(item);

  const flavorChips = getV4FlavorChipsForProduct(item.productType);
  const parsedFlavor = parseFlavorNotes(item.flavorNotes, flavorChips);
  const [customFlavorDraft, setCustomFlavorDraft] = useState(
    parsedFlavor.customText,
  );

  // Sync draft when external changes (reset/restore) clear or replace flavorNotes
  useEffect(() => {
    setCustomFlavorDraft(parseFlavorNotes(item.flavorNotes, flavorChips).customText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetEpoch]);

  // Preset chip vs "Other" state for custom-cake & dozen items
  const isCustomCakePreset =
    item.servings !== undefined &&
    CUSTOM_CAKE_SERVING_PRESETS.some((preset) => preset.value === item.servings);
  const [customCakeOtherOpen, setCustomCakeOtherOpen] = useState(
    () => item.servings !== undefined && !isCustomCakePreset,
  );
  const showCustomCakeOtherInput =
    customCakeOtherOpen || (item.servings !== undefined && !isCustomCakePreset);

  const dozenValue =
    item.productType === "cupcakes"
      ? item.cupcakeCount
      : item.productType === "sugar-cookies"
        ? item.cookieCount
        : item.productType === "macarons"
          ? item.macaronCount
          : undefined;
  const isDozenPreset =
    dozenValue !== undefined &&
    (DOZEN_COUNT_PRESETS as readonly number[]).includes(dozenValue);
  const [dozenOtherOpen, setDozenOtherOpen] = useState(
    () => dozenValue !== undefined && !isDozenPreset,
  );
  const showDozenOtherInput =
    dozenOtherOpen || (dozenValue !== undefined && !isDozenPreset);

  const hasCakeDetailValue = Boolean(
    item.tiers !== undefined ||
      item.shape ||
      item.icingStyle ||
      errors[`${prefix}.tiers`] ||
      errors[`${prefix}.shape`] ||
      errors[`${prefix}.icingStyle`],
  );
  const [cakeDetailsOpen, setCakeDetailsOpen] = useState(hasCakeDetailValue);
  const [topperOpen, setTopperOpen] = useState(() =>
    Boolean(item.topperText || errors[`${prefix}.topperText`]),
  );
  const [itemPaletteOpen, setItemPaletteOpen] = useState(() =>
    Boolean(item.colorPalette || errors[`${prefix}.colorPalette`]),
  );

  useEffect(() => {
    if (errors[`${prefix}.tiers`] || errors[`${prefix}.shape`] || errors[`${prefix}.icingStyle`]) {
      setCakeDetailsOpen(true);
    }
    if (errors[`${prefix}.topperText`]) {
      setTopperOpen(true);
    }
    if (errors[`${prefix}.colorPalette`]) {
      setItemPaletteOpen(true);
    }
  }, [errors, prefix]);

  const countErrorKey =
    item.productType === "wedding-cake"
      ? `${prefix}.weddingServings`
      : item.productType === "custom-cake"
        ? `${prefix}.servings`
        : item.productType === "cupcakes"
          ? `${prefix}.cupcakeCount`
          : item.productType === "sugar-cookies"
            ? `${prefix}.cookieCount`
            : item.productType === "macarons"
              ? `${prefix}.macaronCount`
              : `${prefix}.kitCount`;
  const countError =
    errors[countErrorKey] ??
    (item.productType === "wedding-cake" ? errors[`${prefix}.servings`] : undefined);

  const panelId = `v4-item-panel-${item.productType}`;

  const toggleFlavorChip = (chip: string) => {
    const exists = parsedFlavor.selectedChips.includes(chip);
    const nextChips = exists
      ? parsedFlavor.selectedChips.filter((entry) => entry !== chip)
      : [...parsedFlavor.selectedChips, chip];

    onUpdateItem(item.productType, {
      flavorNotes: serializeFlavorNotes(nextChips, customFlavorDraft),
    });
  };

  const handleCustomFlavorChange = (nextText: string) => {
    setCustomFlavorDraft(nextText);
    onUpdateItem(item.productType, {
      flavorNotes: serializeFlavorNotes(parsedFlavor.selectedChips, nextText),
    });
  };

  return (
    <div
      className={cn(
        "overflow-hidden rounded-[1.5rem] border transition",
        countError
          ? "border-rose-300 bg-rose-50/35"
          : "border-charcoal/12 bg-white",
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggleExpand}
        className="flex min-h-[58px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-cream/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-gold/60 sm:px-5"
      >
        <div className="min-w-0">
          <p className="font-serif text-[1.25rem] font-medium leading-tight text-charcoal">
            {productLabel}
          </p>
          {ready ? (
            <p className="mt-0.5 text-[13px] text-charcoal/60">
              {formatSelectedItemSummary(item)}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-medium",
              ready
                ? "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200"
                : countError
                  ? "bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200"
                  : "bg-cream/70 text-charcoal/75 ring-1 ring-inset ring-charcoal/12",
            )}
          >
            {ready ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            <span>{ready ? "Ready" : "Choose how many"}</span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "h-4 w-4 text-charcoal/55 transition-transform duration-200",
              expanded && "rotate-180",
            )}
          />
        </div>
      </button>

      {expanded ? (
        <div
          id={panelId}
          className="space-y-5 border-t border-charcoal/8 px-4 py-4 sm:px-5 sm:py-5"
        >
          {/* Required Count Control */}
          {item.productType === "custom-cake" ? (
            <div className="space-y-2.5">
              <V4FieldLabel id={`v4-${item.productType}-count-label`} required>
                Estimated servings
              </V4FieldLabel>
              <div
                role="group"
                aria-labelledby={`v4-${item.productType}-count-label`}
                aria-describedby={getDescribedBy(
                  isSmartDefaulted && `v4-${item.productType}-smart-help`,
                  countError && getErrorDescriptionId(countErrorKey),
                )}
                className="flex flex-wrap gap-2"
              >
                {CUSTOM_CAKE_SERVING_PRESETS.map((preset, index) => {
                  const active =
                    !customCakeOtherOpen && item.servings === preset.value;
                  return (
                    <ChoiceChip
                      key={preset.label}
                      active={active}
                      buttonRef={
                        index === 0 && !showCustomCakeOtherInput
                          ? registerFieldRef(countErrorKey)
                          : undefined
                      }
                      onClick={() => {
                        setCustomCakeOtherOpen(false);
                        onManualCountEdit("custom-cake");
                        onUpdateItem("custom-cake", { servings: preset.value });
                      }}
                    >
                      {preset.label}
                    </ChoiceChip>
                  );
                })}
                <ChoiceChip
                  active={showCustomCakeOtherInput}
                  onClick={() => {
                    setCustomCakeOtherOpen(true);
                    if (isCustomCakePreset) {
                      onManualCountEdit("custom-cake");
                      onUpdateItem("custom-cake", { servings: undefined });
                    }
                  }}
                >
                  Other
                </ChoiceChip>
              </div>
              {showCustomCakeOtherInput ? (
                <Input
                  id={`v4-${item.productType}-servings`}
                  ref={registerFieldRef(countErrorKey)}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={item.servings === undefined ? "" : String(item.servings)}
                  onChange={(event) => {
                    onManualCountEdit("custom-cake");
                    onUpdateItem("custom-cake", {
                      servings: parseNumericTextInput(event.target.value),
                    });
                  }}
                  onBlur={onBlurValidate}
                  placeholder="Enter estimated servings (e.g. 75)"
                  className={cn(
                    "max-w-xs scroll-mb-28 text-base",
                    getFieldErrorClass(countError),
                  )}
                  required
                  aria-required="true"
                  aria-label="Estimated servings"
                  aria-invalid={Boolean(countError)}
                  aria-describedby={getDescribedBy(
                    isSmartDefaulted && `v4-${item.productType}-smart-help`,
                    countError && getErrorDescriptionId(countErrorKey),
                  )}
                />
              ) : null}
              {isSmartDefaulted ? (
                <p
                  id={`v4-${item.productType}-smart-help`}
                  className="text-[13px] leading-5 text-charcoal/65"
                >
                  Based on your guest count. Change it anytime.
                </p>
              ) : null}
              <V4InlineError
                id={getErrorDescriptionId(countErrorKey)}
                message={countError}
              />
            </div>
          ) : null}

          {item.productType === "wedding-cake" ? (
            <div className="space-y-1.5">
              <V4FieldLabel htmlFor="v4-wedding-servings" required>
                Estimated servings
              </V4FieldLabel>
              <Input
                id="v4-wedding-servings"
                ref={registerFieldRef(countErrorKey)}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={
                  (item.weddingServings ?? item.servings) === undefined
                    ? ""
                    : String(item.weddingServings ?? item.servings)
                }
                onChange={(event) => {
                  onManualCountEdit("wedding-cake");
                  onUpdateItem("wedding-cake", {
                    weddingServings: parseNumericTextInput(event.target.value),
                    servings: undefined,
                  });
                }}
                onBlur={onBlurValidate}
                placeholder="e.g. 120"
                className={cn(
                  "max-w-xs scroll-mb-28 text-base",
                  getFieldErrorClass(countError),
                )}
                required
                aria-required="true"
                aria-invalid={Boolean(countError)}
                aria-describedby={getDescribedBy(
                  "v4-wedding-servings-help",
                  isSmartDefaulted && "v4-wedding-smart-help",
                  countError && getErrorDescriptionId(countErrorKey),
                )}
              />
              <p
                id="v4-wedding-servings-help"
                className="text-[13px] leading-5 text-charcoal/65"
              >
                {weddingStartingAmount !== undefined
                  ? `Wedding cakes start at $${weddingStartingAmount.toLocaleString("en-US")}. `
                  : null}
                Most weddings plan one serving per guest.
              </p>
              {isSmartDefaulted ? (
                <p
                  id="v4-wedding-smart-help"
                  className="text-[13px] leading-5 text-charcoal/65"
                >
                  Based on your guest count. Change it anytime.
                </p>
              ) : null}
              <V4InlineError
                id={getErrorDescriptionId(countErrorKey)}
                message={countError}
              />
            </div>
          ) : null}

          {item.productType === "cupcakes" ||
          item.productType === "sugar-cookies" ||
          item.productType === "macarons" ? (
            <div className="space-y-2.5">
              <V4FieldLabel id={`v4-${item.productType}-count-label`} required>
                {item.productType === "cupcakes"
                  ? "How many cupcakes?"
                  : item.productType === "sugar-cookies"
                    ? "How many cookies?"
                    : "How many macarons?"}
              </V4FieldLabel>
              <div
                role="group"
                aria-labelledby={`v4-${item.productType}-count-label`}
                aria-describedby={
                  countError ? getErrorDescriptionId(countErrorKey) : undefined
                }
                className="flex flex-wrap gap-2"
              >
                {DOZEN_COUNT_PRESETS.map((preset, index) => {
                  const active = !dozenOtherOpen && dozenValue === preset;
                  const countField =
                    item.productType === "cupcakes"
                      ? "cupcakeCount"
                      : item.productType === "sugar-cookies"
                        ? "cookieCount"
                        : "macaronCount";

                  return (
                    <ChoiceChip
                      key={preset}
                      active={active}
                      buttonRef={
                        index === 0 && !showDozenOtherInput
                          ? registerFieldRef(countErrorKey)
                          : undefined
                      }
                      onClick={() => {
                        setDozenOtherOpen(false);
                        onUpdateItem(item.productType, {
                          [countField]: preset,
                        });
                      }}
                    >
                      {preset}
                    </ChoiceChip>
                  );
                })}
                <ChoiceChip
                  active={showDozenOtherInput}
                  onClick={() => {
                    const countField =
                      item.productType === "cupcakes"
                        ? "cupcakeCount"
                        : item.productType === "sugar-cookies"
                          ? "cookieCount"
                          : "macaronCount";
                    setDozenOtherOpen(true);
                    if (isDozenPreset) {
                      onUpdateItem(item.productType, {
                        [countField]: undefined,
                      });
                    }
                  }}
                >
                  Other
                </ChoiceChip>
              </div>
              {showDozenOtherInput ? (
                <Input
                  id={`v4-${item.productType}-count-input`}
                  ref={registerFieldRef(countErrorKey)}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={dozenValue === undefined ? "" : String(dozenValue)}
                  onChange={(event) => {
                    const countField =
                      item.productType === "cupcakes"
                        ? "cupcakeCount"
                        : item.productType === "sugar-cookies"
                          ? "cookieCount"
                          : "macaronCount";
                    onUpdateItem(item.productType, {
                      [countField]: parseNumericTextInput(event.target.value),
                    });
                  }}
                  onBlur={onBlurValidate}
                  placeholder="Enter count (12 or more)"
                  className={cn(
                    "max-w-xs scroll-mb-28 text-base",
                    getFieldErrorClass(countError),
                  )}
                  required
                  aria-required="true"
                  aria-label={
                    item.productType === "cupcakes"
                      ? "How many cupcakes?"
                      : item.productType === "sugar-cookies"
                        ? "How many cookies?"
                        : "How many macarons?"
                  }
                  aria-invalid={Boolean(countError)}
                  aria-describedby={
                    countError ? getErrorDescriptionId(countErrorKey) : undefined
                  }
                />
              ) : null}
              <V4InlineError
                id={getErrorDescriptionId(countErrorKey)}
                message={countError}
              />
            </div>
          ) : null}

          {item.productType === "diy-kit" ? (
            <div className="space-y-1.5">
              <V4FieldLabel htmlFor="v4-diy-kit-count" required>
                How many kits?
              </V4FieldLabel>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease kit count"
                  disabled={(item.kitCount ?? 1) <= 1}
                  onClick={() =>
                    onUpdateItem("diy-kit", {
                      kitCount: Math.max(1, (item.kitCount ?? 1) - 1),
                    })
                  }
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-charcoal/16 bg-white text-charcoal transition hover:border-charcoal/35 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </button>
                <Input
                  id="v4-diy-kit-count"
                  ref={registerFieldRef(countErrorKey)}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={item.kitCount === undefined ? "" : String(item.kitCount)}
                  onChange={(event) =>
                    onUpdateItem("diy-kit", {
                      kitCount: parseNumericTextInput(event.target.value),
                    })
                  }
                  onBlur={onBlurValidate}
                  className={cn(
                    "w-24 scroll-mb-28 text-center text-base",
                    getFieldErrorClass(countError),
                  )}
                  required
                  aria-required="true"
                  aria-invalid={Boolean(countError)}
                  aria-describedby={
                    countError ? getErrorDescriptionId(countErrorKey) : undefined
                  }
                />
                <button
                  type="button"
                  aria-label="Increase kit count"
                  disabled={(item.kitCount ?? 0) >= MAX_ORDER_ITEM_COUNT}
                  onClick={() =>
                    onUpdateItem("diy-kit", {
                      kitCount: Math.min(MAX_ORDER_ITEM_COUNT, (item.kitCount ?? 0) + 1),
                    })
                  }
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-charcoal/16 bg-white text-charcoal transition hover:border-charcoal/35 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <V4InlineError
                id={getErrorDescriptionId(countErrorKey)}
                message={countError}
              />
            </div>
          ) : null}

          {/* Flavor (optional) */}
          <div className="space-y-2.5">
            <V4FieldLabel htmlFor={`v4-${item.productType}-flavor-other`}>
              Flavor (optional)
            </V4FieldLabel>
            {flavorChips.length > 0 ? (
              <div
                role="group"
                aria-label={`${productLabel} flavor ideas`}
                className="flex flex-wrap gap-2"
              >
                {flavorChips.map((chip) => (
                  <ChoiceChip
                    key={chip}
                    active={parsedFlavor.selectedChips.includes(chip)}
                    onClick={() => toggleFlavorChip(chip)}
                  >
                    {chip}
                  </ChoiceChip>
                ))}
              </div>
            ) : null}
            <Input
              id={`v4-${item.productType}-flavor-other`}
              ref={registerFieldRef(`${prefix}.flavorNotes`)}
              type="text"
              value={customFlavorDraft}
              maxLength={MAX_FLAVOR_NOTES_LENGTH}
              onChange={(event) => handleCustomFlavorChange(event.target.value)}
              placeholder="Other flavors or fillings"
              className={cn(
                "scroll-mb-28 text-base",
                getFieldErrorClass(errors[`${prefix}.flavorNotes`]),
              )}
              aria-invalid={Boolean(errors[`${prefix}.flavorNotes`])}
              aria-describedby={
                errors[`${prefix}.flavorNotes`]
                  ? getErrorDescriptionId(`${prefix}.flavorNotes`)
                  : undefined
              }
            />
            <V4InlineError
              id={getErrorDescriptionId(`${prefix}.flavorNotes`)}
              message={errors[`${prefix}.flavorNotes`]}
            />
          </div>

          {/* Design notes for this item (optional) */}
          <div className="space-y-1.5">
            <V4FieldLabel htmlFor={`v4-${item.productType}-design-notes`}>
              Design notes for this item (optional)
            </V4FieldLabel>
            <Textarea
              id={`v4-${item.productType}-design-notes`}
              ref={registerFieldRef(`${prefix}.designNotes`)}
              rows={4}
              maxLength={1200}
              value={item.designNotes ?? ""}
              onChange={(event) =>
                onUpdateItem(item.productType, {
                  designNotes: event.target.value || undefined,
                })
              }
              placeholder="Theme, characters, florals, or details you love"
              className={cn(
                "min-h-[104px] scroll-mb-28 text-base",
                getFieldErrorClass(errors[`${prefix}.designNotes`]),
              )}
              aria-invalid={Boolean(errors[`${prefix}.designNotes`])}
              aria-describedby={
                errors[`${prefix}.designNotes`]
                  ? getErrorDescriptionId(`${prefix}.designNotes`)
                  : undefined
              }
            />
            <V4InlineError
              id={getErrorDescriptionId(`${prefix}.designNotes`)}
              message={errors[`${prefix}.designNotes`]}
            />
          </div>

          {/* Saved gallery design (ONLY if non-empty) */}
          {item.inspirationNotes ? (
            <div className="space-y-1.5 rounded-[1.25rem] border border-gold/30 bg-cream/55 p-3.5">
              <V4FieldLabel htmlFor={`v4-${item.productType}-gallery-design`}>
                Saved gallery design (optional)
              </V4FieldLabel>
              <Textarea
                id={`v4-${item.productType}-gallery-design`}
                ref={registerFieldRef(`${prefix}.inspirationNotes`)}
                rows={2}
                maxLength={MAX_INSPIRATION_NOTES_LENGTH}
                value={item.inspirationNotes}
                onChange={(event) =>
                  onUpdateItem(item.productType, {
                    inspirationNotes: event.target.value || undefined,
                  })
                }
                className={cn(
                  "min-h-[76px] scroll-mb-28 text-base",
                  getFieldErrorClass(errors[`${prefix}.inspirationNotes`]),
                )}
              />
              <V4InlineError
                id={getErrorDescriptionId(`${prefix}.inspirationNotes`)}
                message={errors[`${prefix}.inspirationNotes`]}
              />
            </div>
          ) : null}

          {/* Collapsed Disclosures */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap gap-2">
              {isCake ? (
                <DisclosureButton
                  open={cakeDetailsOpen}
                  label="+ Tiers, shape and icing (optional)"
                  controlsId={`v4-${item.productType}-cake-details`}
                  onToggle={() => setCakeDetailsOpen((current) => !current)}
                />
              ) : null}
              <DisclosureButton
                open={topperOpen}
                label="+ Add wording or a topper"
                controlsId={`v4-${item.productType}-topper`}
                onToggle={() => setTopperOpen((current) => !current)}
              />
              <DisclosureButton
                open={itemPaletteOpen}
                label="+ Colors for this item only"
                controlsId={`v4-${item.productType}-palette`}
                onToggle={() => setItemPaletteOpen((current) => !current)}
              />
            </div>

            {isCake && cakeDetailsOpen ? (
              <div
                id={`v4-${item.productType}-cake-details`}
                className="grid gap-4 rounded-[1.25rem] border border-charcoal/10 bg-cream/40 p-4 sm:grid-cols-3"
              >
                <div className="space-y-1.5">
                  <V4FieldLabel htmlFor={`v4-${item.productType}-tiers`}>
                    Tiers (optional)
                  </V4FieldLabel>
                  <Input
                    id={`v4-${item.productType}-tiers`}
                    ref={registerFieldRef(`${prefix}.tiers`)}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={item.tiers === undefined ? "" : String(item.tiers)}
                    onChange={(event) =>
                      onUpdateItem(item.productType, {
                        tiers: parseNumericTextInput(event.target.value),
                      })
                    }
                    onBlur={onBlurValidate}
                    placeholder="1 to 6"
                    className={cn(
                      "scroll-mb-28 text-base",
                      getFieldErrorClass(errors[`${prefix}.tiers`]),
                    )}
                    aria-invalid={Boolean(errors[`${prefix}.tiers`])}
                  />
                  <V4InlineError
                    id={getErrorDescriptionId(`${prefix}.tiers`)}
                    message={errors[`${prefix}.tiers`]}
                  />
                </div>

                <div className="space-y-1.5">
                  <V4FieldLabel htmlFor={`v4-${item.productType}-shape`}>
                    Shape (optional)
                  </V4FieldLabel>
                  <Select
                    id={`v4-${item.productType}-shape`}
                    ref={registerFieldRef(`${prefix}.shape`)}
                    value={item.shape ?? ""}
                    onChange={(event) =>
                      onUpdateItem(item.productType, {
                        shape: (event.target.value || undefined) as InquiryProductItem["shape"],
                      })
                    }
                    className="text-base"
                  >
                    <option value="">No preference yet</option>
                    {cakeShapeOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <V4FieldLabel htmlFor={`v4-${item.productType}-finish`}>
                    Icing and finish (optional)
                  </V4FieldLabel>
                  <Select
                    id={`v4-${item.productType}-finish`}
                    ref={registerFieldRef(`${prefix}.icingStyle`)}
                    value={item.icingStyle ?? ""}
                    onChange={(event) =>
                      onUpdateItem(item.productType, {
                        icingStyle: (event.target.value || undefined) as InquiryProductItem["icingStyle"],
                      })
                    }
                    className="text-base"
                  >
                    <option value="">No preference yet</option>
                    {icingStyleOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            ) : null}

            {topperOpen ? (
              <div
                id={`v4-${item.productType}-topper`}
                className="space-y-1.5 rounded-[1.25rem] border border-charcoal/10 bg-cream/40 p-4"
              >
                <V4FieldLabel htmlFor={`v4-${item.productType}-topper-input`}>
                  Wording or topper (optional)
                </V4FieldLabel>
                <Textarea
                  id={`v4-${item.productType}-topper-input`}
                  ref={registerFieldRef(`${prefix}.topperText`)}
                  rows={2}
                  maxLength={240}
                  value={item.topperText ?? ""}
                  onChange={(event) =>
                    onUpdateItem(item.productType, {
                      topperText: event.target.value || undefined,
                    })
                  }
                  placeholder="Happy 40th, Jess"
                  className={cn(
                    "min-h-[76px] scroll-mb-28 text-base",
                    getFieldErrorClass(errors[`${prefix}.topperText`]),
                  )}
                  aria-invalid={Boolean(errors[`${prefix}.topperText`])}
                />
                <V4InlineError
                  id={getErrorDescriptionId(`${prefix}.topperText`)}
                  message={errors[`${prefix}.topperText`]}
                />
              </div>
            ) : null}

            {itemPaletteOpen ? (
              <div
                id={`v4-${item.productType}-palette`}
                className="border-t border-charcoal/8 pt-4 sm:rounded-[1.25rem] sm:border sm:border-charcoal/10 sm:bg-cream/40 sm:p-4"
              >
                <ColorPaletteSelectorV4
                  idPrefix={`item-${item.productType}`}
                  label={`Colors for ${productLabel} only (optional)`}
                  helperText={`Only if ${productLabel} should look different from the rest of your order. You'll choose colors for your whole order in the next step.`}
                  value={item.colorPalette}
                  onChange={(nextValue) =>
                    onUpdateItem(item.productType, { colorPalette: nextValue })
                  }
                  fieldRef={registerFieldRef(`${prefix}.colorPalette`)}
                  error={errors[`${prefix}.colorPalette`]}
                  maxLength={MAX_ITEM_COLOR_PALETTE_LENGTH}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function CustomizeItemsStepV4({
  values,
  catalogMap,
  expandedItems,
  smartDefaultedItems,
  errors,
  registerFieldRef,
  onToggleExpand,
  onUpdateItem,
  onManualCountEdit,
  onBlurValidate,
  resetEpoch,
}: {
  values: InquiryFormValues;
  catalogMap: Record<ProductType, InquiryCatalogItem>;
  expandedItems: Partial<Record<ProductType, boolean>>;
  smartDefaultedItems: Set<ProductType>;
  errors: ErrorMap;
  registerFieldRef: RegisterFieldRef;
  onToggleExpand: (productType: ProductType) => void;
  onUpdateItem: (
    productType: ProductType,
    patch: Partial<InquiryProductItem>,
  ) => void;
  onManualCountEdit: (productType: ProductType) => void;
  onBlurValidate: (event?: FocusEvent<HTMLElement>) => void;
  resetEpoch: number;
}) {
  return (
    <div className="space-y-4 sm:space-y-5">
      <p className="text-[13px] leading-[1.35] text-charcoal/70 sm:text-sm sm:leading-6">
        Just the basics for each item. I&apos;ll fill in the rest with you.
      </p>

      <div className="space-y-3.5">
        {values.orderItems.map((item, index) => (
          <CustomizeItemSectionV4
            key={item.productType}
            item={item}
            itemIndex={index}
            catalogItem={catalogMap[item.productType]}
            expanded={Boolean(expandedItems[item.productType])}
            onToggleExpand={() => onToggleExpand(item.productType)}
            isSmartDefaulted={smartDefaultedItems.has(item.productType)}
            errors={errors}
            registerFieldRef={registerFieldRef}
            onUpdateItem={onUpdateItem}
            onManualCountEdit={onManualCountEdit}
            onBlurValidate={onBlurValidate}
            resetEpoch={resetEpoch}
          />
        ))}
      </div>
    </div>
  );
}

export function StyleInspirationStepV4({
  values,
  logistics,
  featureFlags,
  errors,
  registerFieldRef,
  onFieldChange,
  onInspirationLinksTextChange,
  onLogisticsChange,
  onBlurValidate,
}: {
  values: InquiryFormValues;
  logistics: WizardV4Logistics;
  featureFlags: InquiryFeatureFlags;
  errors: ErrorMap;
  registerFieldRef: RegisterFieldRef;
  onFieldChange: <Key extends keyof InquiryFormValues>(
    key: Key,
    value: InquiryFormValues[Key],
  ) => void;
  onInspirationLinksTextChange: (value: string) => void;
  onLogisticsChange: (patch: Partial<WizardV4Logistics>) => void;
  onBlurValidate: (event?: FocusEvent<HTMLElement>) => void;
}) {
  return (
    <div className="space-y-6 sm:space-y-7">
      <p className="text-[13px] leading-[1.35] text-charcoal/70 sm:text-sm sm:leading-6">
        All optional. Share what you have and skip what you don&apos;t.
      </p>

      {/* Color palette (optional) */}
      <ColorPaletteSelectorV4
        idPrefix="overall"
        label="Colors for your whole order (optional)"
        helperText="Pick the colors for everything you're ordering. If you set colors for a single item in Customize Items, I'll use those for that item. Choose No preference if you'd like me to guide the palette."
        value={values.colorPalette}
        onChange={(nextValue) => onFieldChange("colorPalette", nextValue)}
        fieldRef={registerFieldRef("colorPalette")}
        error={errors.colorPalette}
        maxLength={MAX_COLOR_PALETTE_LENGTH}
      />

      {/* Inspiration links (optional) — ONLY when linkFallbackEnabled */}
      {featureFlags.linkFallbackEnabled ? (
        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-inspiration-links">
            Inspiration links (optional)
          </V4FieldLabel>
          <p
            id="v4-inspiration-links-help"
            className="text-[13px] leading-5 text-charcoal/65 sm:text-sm sm:leading-6"
          >
            Paste Pinterest, Instagram, or website links. Make sure they open
            without signing in.
          </p>
          <Textarea
            id="v4-inspiration-links"
            ref={registerFieldRef("inspirationLinks")}
            rows={4}
            value={values.inspirationLinks.join("\n")}
            maxLength={MAX_INSPIRATION_LINKS_TEXT_LENGTH}
            onChange={(event) => onInspirationLinksTextChange(event.target.value)}
            onBlur={onBlurValidate}
            placeholder="https://www.pinterest.com/..."
            className={cn(
              "min-h-[116px] scroll-mb-28 text-base",
              getFieldErrorClass(errors.inspirationLinks),
            )}
            aria-invalid={Boolean(errors.inspirationLinks)}
            aria-describedby={getDescribedBy(
              "v4-inspiration-links-help",
              "v4-inspiration-links-count",
              errors.inspirationLinks &&
                getErrorDescriptionId("inspirationLinks"),
            )}
          />
          <p
            id="v4-inspiration-links-count"
            className="text-[13px] leading-5 text-charcoal/65"
          >
            {countValidInspirationLinks(values.inspirationLinks)} of{" "}
            {MAX_INSPIRATION_LINKS} links added (one per line).
          </p>
          <V4InlineError
            id={getErrorDescriptionId("inspirationLinks")}
            message={errors.inspirationLinks}
          />
        </div>
      ) : null}

      {/* Theme and overall look (optional) */}
      <div className="space-y-1.5">
        <V4FieldLabel htmlFor="v4-inspiration-text">
          Theme and overall look (optional)
        </V4FieldLabel>
        <Textarea
          id="v4-inspiration-text"
          ref={registerFieldRef("inspirationText")}
          rows={5}
          maxLength={MAX_INSPIRATION_NOTES_LENGTH}
          value={values.inspirationText ?? ""}
          onChange={(event) =>
            onFieldChange("inspirationText", event.target.value || undefined)
          }
          placeholder="Mood, theme, venue feel, or anything the links don't show"
          className={cn(
            "min-h-[132px] scroll-mb-28 text-base",
            getFieldErrorClass(errors.inspirationText),
          )}
          aria-invalid={Boolean(errors.inspirationText)}
          aria-describedby={getDescribedBy(
            "v4-inspiration-text-count",
            errors.inspirationText && getErrorDescriptionId("inspirationText"),
          )}
        />
        <p
          id="v4-inspiration-text-count"
          className="text-[13px] leading-5 text-charcoal/65"
        >
          {values.inspirationText?.length ?? 0} of {MAX_INSPIRATION_NOTES_LENGTH}{" "}
          characters.
        </p>
        <V4InlineError
          id={getErrorDescriptionId("inspirationText")}
          message={errors.inspirationText}
        />
      </div>

      {/* Allergies or ingredient notes (optional) */}
      <div className="space-y-2.5">
        <V4FieldLabel htmlFor="v4-allergy-notes">
          Allergies or ingredient notes (optional)
        </V4FieldLabel>
        <p
          id="v4-allergy-policy"
          className="rounded-[1.1rem] border border-charcoal/10 bg-cream/55 px-3.5 py-2.5 text-[13px] leading-5 text-charcoal/75 sm:text-sm sm:leading-6"
        >
          {bakeryAllergenDisclosure}
        </p>
        <AutoGrowTextarea
          id="v4-allergy-notes"
          value={logistics.allergyNotes ?? ""}
          maxLength={MAX_ALLERGY_NOTES_LENGTH}
          onValueChange={(nextValue) =>
            onLogisticsChange({
              allergyNotes: nextValue || undefined,
            })
          }
          placeholder="Allergies or ingredients to avoid"
          aria-describedby="v4-allergy-policy v4-allergy-help"
        />
        <p
          id="v4-allergy-help"
          className="text-[13px] leading-5 text-charcoal/65"
        >
          I&apos;ll let you know what&apos;s possible before you book.
        </p>
      </div>

      {/* Static Photos note box (NO file upload) */}
      <div className="rounded-[1.4rem] border border-charcoal/10 bg-cream/55 px-4 py-4 text-sm leading-6 text-charcoal/75 sm:px-5">
        Have photos or screenshots? No need to upload anything. After I reply,
        you can send inspiration photos by text or email.
      </div>
    </div>
  );
}

const REVIEW_EDIT_CLASS =
  "inline-flex min-h-[44px] shrink-0 items-center rounded-full border border-white/20 px-3.5 text-[13px] font-medium text-ivory/90 transition hover:border-white/40 hover:text-ivory focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60";

function ReviewCardV4({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-[1.25rem] border border-white/12 bg-white/[0.05] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 className="text-sm font-semibold text-ivory">{title}</h4>
        {actions ? <div className="-mr-1 flex items-center gap-2">{actions}</div> : null}
      </div>
      <div className="mt-1.5 space-y-1">{children}</div>
    </div>
  );
}

function ReviewLineV4({
  label,
  children,
  preserveLines = false,
  singleLine = false,
  stacked = false,
}: {
  label: string;
  children: ReactNode;
  preserveLines?: boolean;
  // Values the customer is typing below on this step stay on one line, so the summary above
  // the field never changes height while they type.
  singleLine?: boolean;
  stacked?: boolean;
}) {
  return (
    <p
      className={cn(
        "grid gap-x-3 text-sm leading-6",
        stacked
          ? "grid-cols-1 sm:grid-cols-[9rem_minmax(0,1fr)]"
          : "grid-cols-[8.25rem_minmax(0,1fr)] sm:grid-cols-[9rem_minmax(0,1fr)]",
      )}
    >
      <span className={cn("text-ivory/65", stacked && "text-[13px] leading-5 sm:text-sm sm:leading-6")}>
        {label}
      </span>
      <span
        title={singleLine && typeof children === "string" ? children : undefined}
        className={cn(
          "min-w-0 text-ivory/90",
          singleLine
            ? "truncate"
            : "break-words [overflow-wrap:anywhere]",
          preserveLines && !singleLine && "whitespace-pre-wrap",
        )}
      >
        {children}
      </span>
    </p>
  );
}

function ReviewDetailV4({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="mt-0.5 break-words text-[13px] leading-5 text-ivory/80 [overflow-wrap:anywhere]">
      <span className="text-ivory/62">{label}:</span> {children}
    </p>
  );
}

export function ReviewSubmitStepV4({
  values,
  logistics,
  freeTextNote,
  catalogMap,
  featureFlags,
  linksPausedNoteVisible,
  errors,
  registerFieldRef,
  onFieldChange,
  onFreeTextNoteChange,
  onJumpToStep,
  onBlurValidate,
}: {
  values: InquiryFormValues;
  logistics: WizardV4Logistics;
  freeTextNote: string;
  catalogMap: Record<ProductType, InquiryCatalogItem>;
  featureFlags: InquiryFeatureFlags;
  linksPausedNoteVisible: boolean;
  errors: ErrorMap;
  registerFieldRef: RegisterFieldRef;
  onFieldChange: <Key extends keyof InquiryFormValues>(
    key: Key,
    value: InquiryFormValues[Key],
  ) => void;
  onFreeTextNoteChange: (value: string) => void;
  onJumpToStep: (stepId: InquiryWizardV4StepId) => void;
  onBlurValidate: (event?: FocusEvent<HTMLElement>) => void;
}) {
  const isPresetHowHeard = Boolean(
    values.howDidYouHear &&
      (HOW_DID_YOU_HEAR_CHIPS as readonly string[]).includes(
        values.howDidYouHear,
      ),
  );
  const [otherHeardOpen, setOtherHeardOpen] = useState(
    () => Boolean(values.howDidYouHear) && !isPresetHowHeard,
  );
  const showOtherHeardInput =
    otherHeardOpen || (Boolean(values.howDidYouHear) && !isPresetHowHeard);

  const [noteOpen, setNoteOpen] = useState(() =>
    Boolean(freeTextNote.trim() || errors.additionalNotes),
  );
  // The review shows the whole note, copied when the customer leaves the note field rather than
  // on every keystroke, so the summary above never grows (and shifts the field) while they type.
  const [reviewNote, setReviewNote] = useState(freeTextNote);
  useEffect(() => {
    if (
      typeof document === "undefined" ||
      document.activeElement?.id !== "v4-additional-note"
    ) {
      setReviewNote(freeTextNote);
    }
  }, [freeTextNote]);
  const [mobileNextStepsOpen, setMobileNextStepsOpen] = useState(false);

  const remainingInfo = getAdditionalNotesRemainingLength(
    logistics,
    values.fulfillmentMethod,
  );
  const remainingChars = Math.max(
    0,
    remainingInfo.maxFreeTextLength - freeTextNote.length,
  );
  const showOverflowWarning =
    remainingInfo.structuredOverflow ||
    freeTextNote.length > remainingInfo.maxFreeTextLength;

  useEffect(() => {
    if (errors.additionalNotes) {
      setNoteOpen(true);
    }
  }, [errors.additionalNotes]);

  const timeWindowLabel = formatTimeWindowLabel(logistics.timeWindow);
  const allergySummary = formatAllergySummary(logistics);
  const normalizedLinks = normalizeInspirationLinks(values.inspirationLinks);
  const phoneHelpText =
    values.preferredContact === "text"
      ? "I'll text your quote here."
      : values.preferredContact === "phone"
        ? "I'll call this number to go over your quote."
        : "For quick questions about your order.";
  const emailHelpText =
    values.preferredContact === "email"
      ? "I'll email your quote here."
      : "For your receipt and order details.";

  return (
    <div className="space-y-6 sm:space-y-7">
      <p className="text-[13px] leading-[1.35] text-charcoal/70 sm:text-sm sm:leading-6">
        Last step. Check your request, tell me how to reach you, then send.
      </p>

      {/* Review: first on the page so customers can check everything before adding contact details */}
      <section
        aria-labelledby="v4-review-heading"
        className="min-w-0 rounded-[1.6rem] border border-charcoal/10 bg-charcoal px-4 py-4 text-ivory sm:px-6 sm:py-6"
      >
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-gold" aria-hidden="true" />
          <h3 id="v4-review-heading" className="text-base font-medium text-ivory">
            Review your request
          </h3>
        </div>

        <div className="mt-3.5 grid min-w-0 gap-3">
          <ReviewCardV4
            title="Event details"
            actions={
              <button
                type="button"
                onClick={() => onJumpToStep("event_details")}
                aria-label="Edit event details"
                className={REVIEW_EDIT_CLASS}
              >
                Edit
              </button>
            }
          >
            <ReviewLineV4 label="Date">
              {values.eventDate ? formatDate(values.eventDate) : "Not set yet"}
            </ReviewLineV4>
            <ReviewLineV4 label="Occasion">
              {values.eventType || "Not set yet"}
            </ReviewLineV4>
            {values.guestCount ? (
              <ReviewLineV4 label="Guests">About {values.guestCount}</ReviewLineV4>
            ) : null}
            <ReviewLineV4 label="Pickup or delivery">
              {values.fulfillmentMethod === "delivery"
                ? `Delivery${values.deliveryZip ? `, ZIP ${values.deliveryZip}` : ""}`
                : "Pickup in Centerville"}
            </ReviewLineV4>
            {values.fulfillmentMethod === "delivery" &&
            logistics.venueAddress?.trim() ? (
              <ReviewLineV4 label="Address">
                {logistics.venueAddress.trim()}
              </ReviewLineV4>
            ) : null}
            <ReviewLineV4 label="Time">{timeWindowLabel ?? "Flexible"}</ReviewLineV4>
            <ReviewLineV4 label="Budget">
              {getBudgetRangeLabel(values.budgetRange)},{" "}
              {getBudgetFlexibilityLabel(values.budgetFlexibility).toLowerCase()}
            </ReviewLineV4>
          </ReviewCardV4>

          <ReviewCardV4
            title="Desserts"
            actions={
              <>
                <button
                  type="button"
                  onClick={() => onJumpToStep("select_desserts")}
                  aria-label="Add or remove desserts"
                  className={REVIEW_EDIT_CLASS}
                >
                  Add or remove
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToStep("customize_items")}
                  aria-label="Edit dessert details"
                  className={REVIEW_EDIT_CLASS}
                >
                  Edit
                </button>
              </>
            }
          >
            <ul className="space-y-2">
              {values.orderItems.map((item) => (
                <li
                  key={item.productType}
                  className="rounded-[1rem] bg-white/6 px-3.5 py-2.5"
                >
                  <p className="text-sm font-medium leading-6 text-ivory">
                    {getV4ProductName(
                      item.productType,
                      catalogMap[item.productType]?.name,
                    )}
                    <span className="font-normal text-ivory/78">
                      {" "}
                      · {formatSelectedItemSummary(item)}
                    </span>
                  </p>
                  {formatV4CakeDetails(item) ? (
                    <ReviewDetailV4 label="Tiers, shape and icing">
                      {formatV4CakeDetails(item)}
                    </ReviewDetailV4>
                  ) : null}
                  {item.flavorNotes ? (
                    <ReviewDetailV4 label="Flavors">{item.flavorNotes}</ReviewDetailV4>
                  ) : null}
                  {item.designNotes ? (
                    <ReviewDetailV4 label="Design">{item.designNotes}</ReviewDetailV4>
                  ) : null}
                  {item.topperText ? (
                    <ReviewDetailV4 label="Wording or topper">
                      {item.topperText}
                    </ReviewDetailV4>
                  ) : null}
                  {item.colorPalette ? (
                    <ReviewDetailV4 label="Colors">{item.colorPalette}</ReviewDetailV4>
                  ) : null}
                  {item.inspirationNotes ? (
                    <ReviewDetailV4 label="Gallery">
                      {item.inspirationNotes}
                    </ReviewDetailV4>
                  ) : null}
                </li>
              ))}
            </ul>
          </ReviewCardV4>

          <ReviewCardV4
            title="Style and inspiration"
            actions={
              <button
                type="button"
                onClick={() => onJumpToStep("style_inspiration")}
                aria-label="Edit style and inspiration"
                className={REVIEW_EDIT_CLASS}
              >
                Edit
              </button>
            }
          >
            <ReviewLineV4 label="Order colors">
              {values.colorPalette?.trim() || "No preference shared"}
            </ReviewLineV4>
            {allergySummary ? (
              <ReviewLineV4 label="Allergies">{allergySummary}</ReviewLineV4>
            ) : null}
            {featureFlags.linkFallbackEnabled && normalizedLinks.length > 0 ? (
              <ReviewLineV4 label="Links">
                {normalizedLinks.length}{" "}
                {normalizedLinks.length === 1 ? "link" : "links"}
              </ReviewLineV4>
            ) : null}
            {values.inspirationText?.trim() ? (
              <ReviewLineV4 label="Theme" preserveLines>
                {values.inspirationText.trim()}
              </ReviewLineV4>
            ) : null}
            {!featureFlags.linkFallbackEnabled && linksPausedNoteVisible ? (
              <div
                role="status"
                className="mt-1 flex items-start gap-2 rounded-xl border border-amber-300/35 bg-amber-500/15 px-3 py-2 text-[13px] leading-5 text-amber-100"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Links are paused right now, so they were not attached. You
                  can send them after I reply.
                </span>
              </div>
            ) : null}
          </ReviewCardV4>

          <ReviewCardV4
            title="Your contact details"
            actions={
              <button
                type="button"
                onClick={() => {
                  const field = document.getElementById("v4-customer-name");
                  field?.focus({ preventScroll: true });
                  field?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
                aria-label="Edit contact details"
                className={REVIEW_EDIT_CLASS}
              >
                Edit
              </button>
            }
          >
            <ReviewLineV4 label="Name" stacked singleLine>
              {values.customerName.trim() || "Add below"}
            </ReviewLineV4>
            <ReviewLineV4 label="Phone" stacked singleLine>
              {values.customerPhone.trim() || "Add below"}
            </ReviewLineV4>
            <ReviewLineV4 label="Email" stacked singleLine>
              {values.customerEmail.trim() || "Add below"}
            </ReviewLineV4>
            <ReviewLineV4 label="Instagram" stacked singleLine>
              {values.instagramHandle?.trim() || "Not added"}
            </ReviewLineV4>
            <ReviewLineV4 label="Quote via" stacked singleLine>
              {values.preferredContact === "text"
                ? "Text"
                : values.preferredContact === "email"
                  ? "Email"
                  : "Phone call"}
            </ReviewLineV4>
            <ReviewLineV4 label="Found me via" stacked singleLine>
              {values.howDidYouHear?.trim() || "Not added"}
            </ReviewLineV4>
            <ReviewLineV4 label="Note" stacked preserveLines>
              {reviewNote.trim() || "Not added"}
            </ReviewLineV4>
          </ReviewCardV4>
        </div>
      </section>


      {/* 1. How should I send your quote? */}
      <div className="space-y-2">
        <V4FieldLabel id="v4-preferred-contact-label">
          How should I send your quote?
        </V4FieldLabel>
        <div
          role="group"
          aria-labelledby="v4-preferred-contact-label"
          aria-describedby={
            errors.preferredContact
              ? getErrorDescriptionId("preferredContact")
              : undefined
          }
          className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-3"
        >
          {PREFERRED_CONTACT_OPTIONS.map((option, index) => (
            <ChoiceChip
              key={option.value}
              active={values.preferredContact === option.value}
              buttonRef={
                index === 0 ? registerFieldRef("preferredContact") : undefined
              }
              className="w-full px-2 sm:px-4"
              onClick={() => onFieldChange("preferredContact", option.value)}
            >
              {option.label}
            </ChoiceChip>
          ))}
        </div>
        <V4InlineError
          id={getErrorDescriptionId("preferredContact")}
          message={errors.preferredContact}
        />
      </div>

      {/* 2. Your name * */}
      <div className="space-y-1.5">
        <V4FieldLabel htmlFor="v4-customer-name" required>
          Your name
        </V4FieldLabel>
        <Input
          id="v4-customer-name"
          ref={registerFieldRef("customerName")}
          type="text"
          value={values.customerName}
          maxLength={120}
          autoComplete="name"
          autoCapitalize="words"
          onChange={(event) => onFieldChange("customerName", event.target.value)}
          onBlur={onBlurValidate}
          placeholder="Full name"
          className={cn(
            "scroll-mb-28 text-base",
            getFieldErrorClass(errors.customerName),
          )}
          required
          aria-required="true"
          aria-invalid={Boolean(errors.customerName)}
          aria-describedby={
            errors.customerName ? getErrorDescriptionId("customerName") : undefined
          }
        />
        <V4InlineError
          id={getErrorDescriptionId("customerName")}
          message={errors.customerName}
        />
      </div>

      {/* 3. Mobile phone * & 4. Email * */}
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-customer-phone" required>
            Mobile phone
          </V4FieldLabel>
          <Input
            id="v4-customer-phone"
            ref={registerFieldRef("customerPhone")}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={values.customerPhone}
            onChange={(event) =>
              onFieldChange("customerPhone", event.target.value)
            }
            onBlur={onBlurValidate}
            placeholder="(801) 555-0123"
            className={cn(
              "scroll-mb-28 text-base",
              getFieldErrorClass(errors.customerPhone),
            )}
            required
            aria-required="true"
            aria-invalid={Boolean(errors.customerPhone)}
            aria-describedby={getDescribedBy(
              "v4-customer-phone-help",
              errors.customerPhone && getErrorDescriptionId("customerPhone"),
            )}
          />
          <p
            id="v4-customer-phone-help"
            className="text-[13px] leading-5 text-charcoal/62"
          >
            {phoneHelpText}
          </p>
          <V4InlineError
            id={getErrorDescriptionId("customerPhone")}
            message={errors.customerPhone}
          />
        </div>

        <div className="space-y-1.5">
          <V4FieldLabel htmlFor="v4-customer-email" required>
            Email
          </V4FieldLabel>
          <Input
            id="v4-customer-email"
            ref={registerFieldRef("customerEmail")}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            value={values.customerEmail}
            onChange={(event) =>
              onFieldChange("customerEmail", event.target.value)
            }
            onBlur={onBlurValidate}
            placeholder="you@example.com"
            className={cn(
              "scroll-mb-28 text-base",
              getFieldErrorClass(errors.customerEmail),
            )}
            required
            aria-required="true"
            aria-invalid={Boolean(errors.customerEmail)}
            aria-describedby={getDescribedBy(
              "v4-customer-email-help",
              errors.customerEmail && getErrorDescriptionId("customerEmail"),
            )}
          />
          <p
            id="v4-customer-email-help"
            className="text-[13px] leading-5 text-charcoal/62"
          >
            {emailHelpText}
          </p>
          <V4InlineError
            id={getErrorDescriptionId("customerEmail")}
            message={errors.customerEmail}
          />
        </div>
      </div>

      {/* Instagram (optional) */}
      <div className="space-y-1.5">
        <V4FieldLabel htmlFor="v4-instagram-handle">Instagram (optional)</V4FieldLabel>
        <Input
          id="v4-instagram-handle"
          ref={registerFieldRef("instagramHandle")}
          type="text"
          value={values.instagramHandle ?? ""}
          maxLength={80}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) =>
            onFieldChange("instagramHandle", event.target.value || undefined)
          }
          onBlur={onBlurValidate}
          placeholder="@yourhandle"
          className={cn(
            "scroll-mb-28 text-base",
            getFieldErrorClass(errors.instagramHandle),
          )}
          aria-invalid={Boolean(errors.instagramHandle)}
          aria-describedby={getDescribedBy(
            "v4-instagram-help",
            errors.instagramHandle && getErrorDescriptionId("instagramHandle"),
          )}
        />
        <p id="v4-instagram-help" className="text-[13px] leading-5 text-charcoal/62">
          Handy if you&apos;d like to share inspiration photos by DM.
        </p>
        <V4InlineError
          id={getErrorDescriptionId("instagramHandle")}
          message={errors.instagramHandle}
        />
      </div>

      {/* 5. How did you find The Sweet Fork? (optional) */}
      <div className="space-y-2.5">
        <V4FieldLabel id="v4-how-heard-label">
          How did you find The Sweet Fork? (optional)
        </V4FieldLabel>
        <div
          role="group"
          aria-labelledby="v4-how-heard-label"
          className="flex flex-wrap gap-2"
        >
          {HOW_DID_YOU_HEAR_CHIPS.map((chip) => {
            const active = !otherHeardOpen && values.howDidYouHear === chip;
            return (
              <ChoiceChip
                key={chip}
                active={active}
                onClick={() => {
                  setOtherHeardOpen(false);
                  onFieldChange("howDidYouHear", active ? undefined : chip);
                }}
              >
                {chip}
              </ChoiceChip>
            );
          })}
          <ChoiceChip
            active={showOtherHeardInput}
            onClick={() => {
              if (showOtherHeardInput) {
                setOtherHeardOpen(false);
                if (!isPresetHowHeard) {
                  onFieldChange("howDidYouHear", undefined);
                }
              } else {
                setOtherHeardOpen(true);
                if (isPresetHowHeard) {
                  onFieldChange("howDidYouHear", undefined);
                }
              }
            }}
          >
            Other
          </ChoiceChip>
        </div>
        {showOtherHeardInput ? (
          <div className="pt-1">
            <Input
              id="v4-how-heard-other"
              ref={registerFieldRef("howDidYouHear")}
              type="text"
              maxLength={120}
              value={values.howDidYouHear ?? ""}
              onChange={(event) =>
                onFieldChange("howDidYouHear", event.target.value || undefined)
              }
              placeholder="Tell me where you found The Sweet Fork"
              aria-label="How did you find The Sweet Fork?"
              className="max-w-md scroll-mb-28 text-base"
            />
          </div>
        ) : null}
      </div>

      {/* 6. + Add a note (optional) */}
      <div className="space-y-3">
        <DisclosureButton
          open={noteOpen}
          label="+ Add a note (optional)"
          controlsId="v4-additional-note-panel"
          onToggle={() => setNoteOpen((current) => !current)}
        />
        {noteOpen ? (
          <div id="v4-additional-note-panel" className="space-y-1.5">
            <V4FieldLabel htmlFor="v4-additional-note">
              Additional note (optional)
            </V4FieldLabel>
            <Textarea
              id="v4-additional-note"
              ref={registerFieldRef("additionalNotes")}
              rows={3}
              value={freeTextNote}
              maxLength={Math.max(0, remainingInfo.maxFreeTextLength)}
              onChange={(event) => onFreeTextNoteChange(event.target.value)}
              onBlur={(event) => {
                setReviewNote(event.currentTarget.value);
                onBlurValidate(event);
              }}
              placeholder="Anything else I should know?"
              className={cn(
                "min-h-[104px] scroll-mb-28 text-base",
                getFieldErrorClass(errors.additionalNotes),
              )}
              aria-invalid={Boolean(errors.additionalNotes || showOverflowWarning)}
              aria-describedby={getDescribedBy(
                "v4-additional-note-count",
                errors.additionalNotes && getErrorDescriptionId("additionalNotes"),
              )}
            />
            <p
              id="v4-additional-note-count"
              className="text-[13px] leading-5 text-charcoal/65"
            >
              {remainingChars} characters remaining.
            </p>
            {showOverflowWarning ? (
              <p role="alert" className="text-sm text-amber-800">
                Please shorten your note so it can be included.
              </p>
            ) : null}
            <V4InlineError
              id={getErrorDescriptionId("additionalNotes")}
              message={errors.additionalNotes}
            />
          </div>
        ) : null}
      </div>

      {/* 9. Mobile collapsible "What happens next?" */}
      <div className="overflow-hidden rounded-[1.4rem] border border-charcoal/10 bg-cream/45 lg:hidden">
        <button
          type="button"
          aria-expanded={mobileNextStepsOpen}
          aria-controls="v4-mobile-what-happens-next"
          onClick={() => setMobileNextStepsOpen((current) => !current)}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium text-charcoal focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-gold/60"
        >
          <span>What happens next?</span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "h-4 w-4 text-charcoal/55 transition-transform duration-200",
              mobileNextStepsOpen && "rotate-180",
            )}
          />
        </button>
        {mobileNextStepsOpen ? (
          <div
            id="v4-mobile-what-happens-next"
            className="space-y-2 border-t border-charcoal/8 px-4 py-3.5 text-sm leading-6 text-charcoal/70"
          >
            <p>
              1. I review your desserts, event timing, and inspiration details
              together.
            </p>
            <p>
              2. You&apos;ll receive a tailored quote within 24 to 48 hours by
              your preferred contact method.
            </p>
            <p>
              3. Once you approve the quote, a 50% deposit reserves your date on
              the calendar.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function WizardV4Sidebar({
  values,
  logistics,
  catalogMap,
}: {
  values: InquiryFormValues;
  logistics: WizardV4Logistics;
  catalogMap: Record<ProductType, InquiryCatalogItem>;
}) {
  const timeWindowLabel = formatTimeWindowLabel(logistics.timeWindow);
  const allergySummary = formatAllergySummary(logistics);

  return (
    <aside className="hidden space-y-5 lg:sticky lg:top-24 lg:block">
      <div className="rounded-[2rem] border border-charcoal/10 bg-white p-6 shadow-soft">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-charcoal/60">
              What happens next
            </p>
            <h2 className="mt-2.5 font-serif text-[1.9rem] leading-tight tracking-[-0.03em] text-charcoal">
              Thoughtful review, then a tailored quote.
            </h2>
          </div>
          <Sparkles className="h-5 w-5 shrink-0 text-charcoal/40" aria-hidden="true" />
        </div>
        <div className="mt-4 space-y-2.5 text-sm leading-6 text-charcoal/68">
          <p>
            1. I review your event details, selected desserts, and inspiration
            together.
          </p>
          <p>
            2. A tailored quote and next steps are sent within 24 to 48 hours.
          </p>
          <p>
            3. Once everything looks right, a 50% deposit reserves your date on
            the calendar.
          </p>
        </div>
      </div>

      <div className="rounded-[2rem] border border-charcoal/10 bg-white p-6 shadow-soft">
        <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-charcoal/60">
          Inquiry snapshot
        </p>
        <div className="mt-3 space-y-0.5">
          <StatRow
            label="Selected desserts"
            value={
              values.orderItems.length > 0
                ? values.orderItems
                    .map(
                      (item) =>
                        getV4ProductName(
                          item.productType,
                          catalogMap[item.productType]?.name,
                        ),
                    )
                    .join(", ")
                : "None yet"
            }
          />
          <StatRow
            label="Event date"
            value={
              values.eventDate ? formatDate(values.eventDate) : "Not set yet"
            }
          />
          <StatRow
            label="Fulfillment"
            value={
              values.fulfillmentMethod === "delivery"
                ? `Delivery${values.deliveryZip ? ` (${values.deliveryZip})` : ""}`
                : "Pickup in Centerville"
            }
          />
          {timeWindowLabel ? (
            <StatRow label="Preferred time" value={timeWindowLabel} />
          ) : null}
          <StatRow
            label="Budget"
            value={getBudgetRangeLabel(values.budgetRange)}
          />
          {allergySummary ? (
            <StatRow label="Allergy notes" value={allergySummary} />
          ) : null}
        </div>
      </div>
    </aside>
  );
}
