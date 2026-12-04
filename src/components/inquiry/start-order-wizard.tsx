"use client";

import {
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Link2,
  LoaderCircle,
  PartyPopper,
  PhoneCall,
  Sparkles,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { trackAnalyticsEvent } from "@/lib/analytics/client";
import {
  INQUIRY_FORM_VERSION,
  consumeInquiryStarted,
  consumeInquiryStepCompleted,
  consumeInquiryStepViewed,
  createInquiryAnalyticsSession,
  emitGenerateLeadAfterPersistence,
  getBudgetBucket,
  getInquiryAnalyticsStep,
  getInquiryFieldId,
  getInquiryValidationErrorCode,
  getLeadTimeBucket,
  getProductCategory,
} from "@/lib/analytics/events";
import { cn, formatDate } from "@/lib/utils";
import {
  budgetFlexibilityOptions,
  budgetRangeOptions,
  cakeShapeOptions,
  createDefaultInquiryItem,
  eventTypeSuggestions,
  getBudgetFlexibilityLabel,
  getBudgetRangeLabel,
  icingStyleOptions,
  inquiryStepDescriptions,
  inquiryStepTitles,
  type InquiryFeatureFlags,
} from "@/lib/inquiries/config";
import { getProductDisplayLabel } from "@/lib/pricing";
import type {
  InquiryCatalogItem,
  InquirySubmissionResponse,
} from "@/lib/inquiries/types";
import {
  createEmptyInquiryValues,
  getMinimumInquiryDate,
  inquiryContactSchema,
  inquiryEventDetailsSchema,
  inquiryItemDetailsSchema,
  inquirySchema,
  inquirySelectionSchema,
  inquiryInspirationSchema,
  normalizeInquiryFormValues,
  type InquiryFormValues,
} from "@/lib/validations/inquiry";
import { submitInquiryRequest } from "@/lib/inquiries/client-submit";
import { MAX_INSPIRATION_LINKS, MAX_INSPIRATION_LINKS_TEXT_LENGTH, normalizeInspirationLinks } from "@/lib/validations/inspiration-links";
import {
  MAX_COLOR_PALETTE_LENGTH,
  MAX_GUEST_COUNT,
  MAX_INSPIRATION_NOTES_LENGTH,
  MAX_ITEM_COLOR_PALETTE_LENGTH,
  MAX_ORDER_ITEM_COUNT,
} from "@/lib/validations/inquiry-limits";
import {
  applyGalleryInquiryContext,
  clearGalleryInquirySelection,
  readGalleryInquirySelection,
  type GalleryInquiryContext,
} from "@/lib/inquiries/gallery-context";
import type { InquiryProductItem, ProductType } from "@/types/domain";
import {
  findStepForErrors,
  flattenIssues,
  formatSelectedItemSummary,
  getDescribedBy,
  getErrorDescriptionId,
  getFieldErrorClass,
  getSafeSubmissionErrorMessage,
  getStepErrorMessage,
  isErrorForStep,
  type ErrorMap,
} from "@/components/inquiry/wizard-helpers";
import {
  colorPaletteOptions,
  canApplyPaletteEdit,
  createWizardDraft,
  getPaletteState,
  getPaletteDetailsCapacity,
  hasMeaningfulWizardValues,
  parseWizardDraft,
  serializePaletteSelection,
  wizardDraftStorageKey,
  type ColorPaletteValue,
  type PaletteState,
  type WizardDraft,
} from "@/components/inquiry/wizard-state";
import {
  FieldLabel,
  InlineError,
  SelectionButton,
  StatRow,
  StepAlert,
  StepMarker,
} from "@/components/inquiry/wizard-ui";

type StartOrderWizardProps = {
  catalog: InquiryCatalogItem[];
  catalogSource: "live" | "fallback";
  featureFlags: InquiryFeatureFlags;
  submissionAvailable: boolean;
  submissionUnavailableMessage?: string;
  galleryContexts: GalleryInquiryContext[];
};

function readInitialWizardDraft(): WizardDraft | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return parseWizardDraft(window.sessionStorage.getItem(wizardDraftStorageKey));
  } catch {
    return null;
  }
}

function clearStoredWizardDraft() {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.sessionStorage.removeItem(wizardDraftStorageKey);
  } catch {
    // Session storage can be unavailable in private or restricted browser modes.
  }
}

function getNextPaletteSelection(
  state: PaletteState,
  optionValue: ColorPaletteValue,
): ColorPaletteValue[] {
  if (optionValue === "no-preference") {
    return state.selectedValues.includes("no-preference") ? [] : ["no-preference"];
  }

  const withoutNoPreference = state.selectedValues.filter(
    (value) => value !== "no-preference",
  );

  if (withoutNoPreference.includes(optionValue)) {
    return withoutNoPreference.filter((value) => value !== optionValue);
  }

  return [...withoutNoPreference, optionValue];
}

function ColorPaletteSelector({
  idPrefix,
  value,
  onChange,
  fieldRef,
  error,
  maxLength,
}: {
  idPrefix: string;
  value?: string;
  onChange: (value: string | undefined) => void;
  fieldRef?: (element: HTMLElement | null) => void;
  error?: string;
  maxLength: number;
}) {
  const [limitMessage, setLimitMessage] = useState<string | undefined>();
  const state = getPaletteState(value);
  const helpId = `${idPrefix}-palette-help`;
  const countId = `${idPrefix}-palette-count`;
  const errorId = getErrorDescriptionId(`${idPrefix}-palette`);
  const detailsId = `${idPrefix}-palette-details`;
  const selectedNoPreference = state.selectedValues.includes("no-preference");
  const count = value?.length ?? 0;
  const lengthError = count > maxLength
    ? `Please shorten the palette to ${maxLength} characters, including selected color names.`
    : limitMessage;
  const displayedError = error ?? lengthError;

  const updatePalette = (
    selectedValues: ColorPaletteValue[],
    customDetails: string,
  ) => {
    const nextValue = serializePaletteSelection(selectedValues, customDetails);
    // Preserve existing draft text; allow it to be shortened even if it starts
    // over the limit. Never silently truncate details to make another label fit.
    if (!canApplyPaletteEdit({ currentValue: value, nextValue, currentDetails: state.customDetails, nextDetails: customDetails, maxLength })) {
      setLimitMessage(`Keep the palette to ${maxLength} characters in total. Shorten the details before adding another color.`);
      return;
    }
    setLimitMessage(undefined);
    onChange(nextValue);
  };

  return (
    <div className="space-y-3">
      <Label id={`${idPrefix}-palette-label`}>Color Palette</Label>
      <p id={helpId} className="text-sm leading-7 text-charcoal/60">
        Select one or more color families, then add exact shades or colors to avoid.
        Choose No preference if you would like The Sweet Fork to guide the palette.
      </p>
      <div
        role="group"
        aria-labelledby={`${idPrefix}-palette-label`}
        aria-describedby={getDescribedBy(helpId, countId, displayedError && errorId)}
        className={cn(
          "flex flex-wrap gap-2 rounded-[1.35rem] border border-charcoal/8 bg-cream/40 p-2",
          displayedError && "border-rose-300 bg-rose-50/70",
        )}
      >
        {colorPaletteOptions.map((option, index) => {
          const selected = state.selectedValues.includes(option.value);

          return (
            <button
              key={option.value}
              type="button"
              ref={index === 0 ? fieldRef : undefined}
              aria-pressed={selected}
              className={cn(
                "min-h-11 rounded-full border px-4 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50",
                selected
                  ? "border-charcoal bg-charcoal text-ivory"
                  : "border-charcoal/10 bg-white text-charcoal hover:border-charcoal/30",
              )}
              onClick={() => {
                const nextSelection = getNextPaletteSelection(state, option.value);
                updatePalette(
                  nextSelection,
                  option.value === "no-preference" ? "" : state.customDetails,
                );
              }}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <InlineError id={errorId} message={displayedError} />
      <div>
        <Label htmlFor={detailsId}>Specific colors or palette details (optional)</Label>
        <Textarea
          id={detailsId}
          value={selectedNoPreference ? "" : state.customDetails}
          maxLength={getPaletteDetailsCapacity(state.selectedValues, maxLength)}
          onChange={(event) => {
            const details = event.target.value;
            const nextSelection = state.selectedValues.filter(
              (optionValue) => optionValue !== "no-preference",
            );

            updatePalette(
              nextSelection.length > 0 || !details ? nextSelection : ["custom"],
              details,
            );
          }}
          placeholder="Specific tones, venue colors, invitation palette, or anything to avoid"
          className="min-h-[104px]"
          disabled={selectedNoPreference}
          aria-describedby={getDescribedBy(helpId, countId, displayedError && errorId)}
          aria-invalid={Boolean(displayedError)}
        />
        <p id={countId} className="mt-2 text-xs leading-6 text-charcoal/65">
          {count} of {maxLength} characters, including selected color names. Longer design ideas belong in the inspiration notes.
        </p>
      </div>
    </div>
  );
}

export function StartOrderWizard({
  catalog,
  catalogSource,
  featureFlags,
  submissionAvailable,
  submissionUnavailableMessage,
  galleryContexts,
}: StartOrderWizardProps) {
  const [startedAt] = useState(() => Date.now());
  const [currentStep, setCurrentStep] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [galleryContext, setGalleryContext] = useState<GalleryInquiryContext | null>(null);
  const [galleryContextAdded, setGalleryContextAdded] = useState(false);
  const [galleryContextMessage, setGalleryContextMessage] = useState("");
  const [activeItemType, setActiveItemType] = useState<ProductType | null>(null);
  const [values, setValues] = useState<InquiryFormValues>(
    createEmptyInquiryValues,
  );
  const [errors, setErrors] = useState<ErrorMap>({});
  const [showBudgetFlexibility, setShowBudgetFlexibility] = useState(false);
  const [honeypotValue, setHoneypotValue] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionResult, setSubmissionResult] = useState<InquirySubmissionResponse | null>(
    null,
  );
  const successTopRef = useRef<HTMLElement | null>(null);
  const wizardTopRef = useRef<HTMLElement | null>(null);
  const wizardCardRef = useRef<HTMLDivElement | null>(null);
  const stepViewportRef = useRef<HTMLDivElement | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const hasMountedRef = useRef(false);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const shouldFocusErrorRef = useRef(false);
  const attemptedStepsRef = useRef<Set<number>>(new Set());
  const analyticsSessionRef = useRef(createInquiryAnalyticsSession());

  const normalizedValues = normalizeInquiryFormValues(values);
  const minimumEventDate = getMinimumInquiryDate();
  const progressPercentage = Math.round(
    ((currentStep + 1) / inquiryStepTitles.length) * 100,
  );
  const selectedItems = values.orderItems;
  const catalogMap = catalog.reduce(
    (accumulator, item) => {
      accumulator[item.productType] = item;
      return accumulator;
    },
    {} as Record<ProductType, InquiryCatalogItem>,
  );

  useEffect(() => {
    const draft = readInitialWizardDraft();

    if (draft) {
      setActiveItemType(draft.activeItemType);
      setCurrentStep(draft.currentStep);
      setHasStarted(draft.currentStep > 0);
      setValues(draft.values);
    }

    setHasRestoredDraft(true);
  }, []);

  useEffect(() => {
    setGalleryContext(readGalleryInquirySelection(galleryContexts));
  }, [galleryContexts]);

  useEffect(() => {
    if (selectedItems.length === 0) {
      setActiveItemType(null);
      return;
    }

    if (!activeItemType || !selectedItems.some((item) => item.productType === activeItemType)) {
      setActiveItemType(selectedItems[0].productType);
    }
  }, [activeItemType, selectedItems]);

  useEffect(() => {
    if (currentStep > 0) {
      setHasStarted(true);
    }
  }, [currentStep]);

  useEffect(() => {
    if (!hasRestoredDraft || typeof window === "undefined") {
      return;
    }

    try {
      if (!hasMeaningfulWizardValues(values)) {
        window.sessionStorage.removeItem(wizardDraftStorageKey);
        return;
      }

      const draft = createWizardDraft({
        activeItemType,
        currentStep,
        values,
      });

      window.sessionStorage.setItem(wizardDraftStorageKey, JSON.stringify(draft));
    } catch {
      // Draft persistence is a browser convenience; the live controlled state remains canonical.
    }
  }, [activeItemType, currentStep, hasRestoredDraft, values]);

  useEffect(() => {
    if (!hasRestoredDraft) {
      return;
    }

    const step = getInquiryAnalyticsStep(currentStep);

    consumeInquiryStepViewed(analyticsSessionRef.current, step.id, () =>
      trackAnalyticsEvent("inquiry_step_viewed", {
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        step_id: step.id,
        step_name: step.name,
        step_number: currentStep + 1,
      }),
    );
  }, [currentStep, hasRestoredDraft]);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }

    if (wizardCardRef.current) {
      wizardCardRef.current.scrollLeft = 0;
    }

    const timeoutId = window.setTimeout(() => {
      const target = wizardTopRef.current ?? stepViewportRef.current;
      const shouldFocusHeading = !shouldFocusErrorRef.current;

      if (!target) {
        return;
      }

      const offset = window.matchMedia("(min-width: 1024px)").matches ? 24 : 12;
      const top = target.getBoundingClientRect().top + window.scrollY - offset;

      window.scrollTo({
        top: Math.max(top, 0),
        behavior: "smooth",
      });

      if (shouldFocusHeading) {
        window.setTimeout(() => {
          stepHeadingRef.current?.focus();
        }, 160);
      }
    }, 120);

    return () => window.clearTimeout(timeoutId);
  }, [currentStep]);

  useEffect(() => {
    if (!shouldFocusErrorRef.current || Object.keys(errors).length === 0) {
      return;
    }

    shouldFocusErrorRef.current = false;
    const keys = Object.keys(errors);
    const firstKey = keys[0];
    const target = fieldRefs.current[firstKey];

    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      if ("focus" in target) {
        window.setTimeout(() => {
          (target as HTMLElement).focus();
        }, 160);
      }
    }
  }, [currentStep, errors]);

  useLayoutEffect(() => {
    if (!submissionResult || !successTopRef.current) {
      return;
    }

    const offset = window.matchMedia("(min-width: 1024px)").matches ? 24 : 12;
    const top = successTopRef.current.getBoundingClientRect().top + window.scrollY - offset;

    window.scrollTo({
      top: Math.max(top, 0),
      behavior: "auto",
    });
  }, [submissionResult]);

  const activeItem =
    selectedItems.find((item) => item.productType === activeItemType) ?? selectedItems[0];

  const stepHasError = Object.keys(errors).some((key) => isErrorForStep(key, currentStep));
  const registerFieldRef =
    (key: string) =>
    (element: HTMLElement | null) => {
      fieldRefs.current[key] = element;
    };

  const itemPath = (productType: ProductType, field: keyof InquiryProductItem) => {
    const index = values.orderItems.findIndex(
      (item) => item.productType === productType,
    );

    return index === -1 ? field : `orderItems.${index}.${field}`;
  };

  const trackInquiryStarted = () => {
    consumeInquiryStarted(analyticsSessionRef.current, () =>
      trackAnalyticsEvent("inquiry_started", {
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
      }),
    );
  };

  const addGalleryInspiration = () => {
    if (!galleryContext) return;
    const result = applyGalleryInquiryContext(values, galleryContext, createDefaultInquiryItem(galleryContext.productType));
    if (result.status === "notes_full") {
      setGalleryContextMessage(`Your ${galleryContext.productLabel.toLowerCase()} inspiration notes are full. Shorten them in Customize Items before adding this design.`);
      return;
    }
    if (result.status === "added") {
      trackInquiryStarted();
      setValues(result.values);
      setActiveItemType((current) => current ?? galleryContext.productType);
    }
    clearGalleryInquirySelection();
    setGalleryContextAdded(true);
    setGalleryContextMessage(`Included in your ${galleryContext.productLabel.toLowerCase()} inspiration notes. You can adjust the details in Customize Items.`);
  };

  const setFieldValue = <Key extends keyof InquiryFormValues>(
    key: Key,
    value: InquiryFormValues[Key],
  ) => {
    trackInquiryStarted();
    setValues((current) => ({
      ...current,
      [key]: value,
    }));
    setErrors((current) => {
      const next = { ...current };
      delete next[key as string];

      if (key === "fulfillmentMethod" && value === "pickup") {
        delete next.deliveryZip;
      }

      return next;
    });
  };

  const trackStepCompleted = (stepIndex: number) => {
    const step = getInquiryAnalyticsStep(stepIndex);

    consumeInquiryStepCompleted(analyticsSessionRef.current, step.id, () => {
      const preparedValues = normalizeInquiryFormValues(values);

      return trackAnalyticsEvent("inquiry_step_completed", {
        budget_bucket: stepIndex === 0 ? getBudgetBucket(preparedValues.budgetRange) : undefined,
        delivery_method:
          stepIndex === 0 ? preparedValues.fulfillmentMethod : undefined,
        has_inspiration_links:
          stepIndex === 3 ? preparedValues.inspirationLinks.length > 0 : undefined,
        lead_time_bucket:
          stepIndex === 0 ? getLeadTimeBucket(preparedValues.eventDate) : undefined,
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        selected_product_count:
          stepIndex >= 1 ? preparedValues.orderItems.length : undefined,
        step_id: step.id,
        step_name: step.name,
        step_number: stepIndex + 1,
      });
    });
  };

  const trackValidationErrors = (stepIndex: number, nextErrors: ErrorMap) => {
    const step = getInquiryAnalyticsStep(stepIndex);

    Object.entries(nextErrors).forEach(([key, message]) => {
      const fieldId = getInquiryFieldId(key);

      trackAnalyticsEvent("inquiry_validation_error", {
        error_code: getInquiryValidationErrorCode(fieldId, message),
        field_id: fieldId,
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        step_id: step.id,
        step_name: step.name,
        step_number: stepIndex + 1,
      });
    });
  };

  const setNumericValue = (
    key: "guestCount",
    rawValue: string,
  ) => {
    const parsed = rawValue === "" ? undefined : Number(rawValue);
    setFieldValue(
      key,
      Number.isFinite(parsed as number) ? parsed : undefined,
    );
  };

  const toggleProductSelection = (productType: ProductType) => {
    trackInquiryStarted();
    setValues((current) => {
      const alreadySelected = current.orderItems.some(
        (item) => item.productType === productType,
      );

      const nextItems = alreadySelected
        ? current.orderItems.filter((item) => item.productType !== productType)
        : [...current.orderItems, createDefaultInquiryItem(productType)];

      nextItems.sort(
        (left, right) =>
          catalog.findIndex((item) => item.productType === left.productType) -
          catalog.findIndex((item) => item.productType === right.productType),
      );

      return {
        ...current,
        orderItems: nextItems,
      };
    });

    setErrors((current) => {
      const next = { ...current };
      delete next.orderItems;
      return next;
    });
  };

  const updateOrderItem = (
    productType: ProductType,
    patch: Partial<InquiryProductItem>,
  ) => {
    trackInquiryStarted();
    setValues((current) => ({
      ...current,
      orderItems: current.orderItems.map((item) =>
        item.productType === productType ? { ...item, ...patch } : item,
      ),
    }));

    setErrors((current) => {
      const next = { ...current };

      Object.keys(patch).forEach((field) => {
        delete next[itemPath(productType, field as keyof InquiryProductItem)];
      });

      return next;
    });
  };

  const setInspirationLinksText = (value: string) => {
    setFieldValue(
      "inspirationLinks",
      value.length === 0 ? [] : value.replace(/\r\n?/g, "\n").split("\n"),
    );
  };

  const validateStep = (
    stepIndex: number,
    nextValues = values,
    options: { focusOnError?: boolean; trackErrors?: boolean } = {},
  ) => {
    const { focusOnError = true, trackErrors = true } = options;
    const preparedValues = normalizeInquiryFormValues(nextValues);
    let nextErrors: ErrorMap = {};

    if (stepIndex === 0) {
      const result = inquiryEventDetailsSchema.safeParse({
        eventType: preparedValues.eventType,
        eventDate: preparedValues.eventDate,
        guestCount: preparedValues.guestCount,
        fulfillmentMethod: preparedValues.fulfillmentMethod,
        deliveryZip: preparedValues.deliveryZip,
        budgetRange: preparedValues.budgetRange,
        budgetFlexibility: preparedValues.budgetFlexibility,
      });

      if (!result.success) {
        nextErrors = flattenIssues(result.error.issues);
      }
    }

    if (stepIndex === 1) {
      const result = inquirySelectionSchema.safeParse({
        orderItems: preparedValues.orderItems.map((item) => ({
          productType: item.productType,
        })),
      });

      if (!result.success) {
        nextErrors = flattenIssues(result.error.issues);
      }
    }

    if (stepIndex === 2) {
      const result = inquiryItemDetailsSchema.safeParse({
        orderItems: preparedValues.orderItems,
      });

      if (!result.success) {
        nextErrors = flattenIssues(result.error.issues);
      }
    }

    if (stepIndex === 3) {
      const result = inquiryInspirationSchema.safeParse({
        colorPalette: preparedValues.colorPalette,
        inspirationLinks: preparedValues.inspirationLinks,
        inspirationText: preparedValues.inspirationText,
      });

      if (!result.success) {
        nextErrors = flattenIssues(result.error.issues);
      }

      if (!featureFlags.linkFallbackEnabled && preparedValues.inspirationLinks.length > 0) {
        nextErrors.inspirationLinks =
          "Reference links are turned off right now. Use notes instead.";
      }
    }

    if (stepIndex === 4) {
      const result = inquiryContactSchema.safeParse({
        customerName: preparedValues.customerName,
        customerEmail: preparedValues.customerEmail,
        customerPhone: preparedValues.customerPhone,
        instagramHandle: preparedValues.instagramHandle,
        preferredContact: preparedValues.preferredContact,
        howDidYouHear: preparedValues.howDidYouHear,
        additionalNotes: preparedValues.additionalNotes,
      });

      if (!result.success) {
        nextErrors = flattenIssues(result.error.issues);
      }
    }

    setErrors((current) => {
      const filtered = Object.fromEntries(
        Object.entries(current).filter(([key]) => !isErrorForStep(key, stepIndex)),
      );

      return {
        ...filtered,
        ...nextErrors,
      };
    });

    if (Object.keys(nextErrors).length > 0) {
      if (trackErrors) {
        trackValidationErrors(stepIndex, nextErrors);
      }

      if (focusOnError) {
        shouldFocusErrorRef.current = true;
      }
      if (focusOnError && stepIndex === 2) {
        const firstInvalidItemKey = Object.keys(nextErrors).find((key) =>
          key.startsWith("orderItems."),
        );

        if (firstInvalidItemKey) {
          const itemIndex = Number(firstInvalidItemKey.split(".")[1]);
          const nextItem = preparedValues.orderItems[itemIndex];

          if (nextItem) {
            setActiveItemType(nextItem.productType);
          }
        }
      }

      return false;
    }

    return true;
  };
  const validateStepOnBlur = (stepIndex: number) => {
    if (
      stepIndex !== currentStep ||
      !attemptedStepsRef.current.has(stepIndex)
    ) {
      return;
    }

    window.setTimeout(() => {
      validateStep(stepIndex, values, {
        focusOnError: false,
        trackErrors: false,
      });
    }, 0);
  };

  const goToNextStep = () => {
    attemptedStepsRef.current.add(currentStep);

    if (!validateStep(currentStep)) {
      return;
    }

    trackStepCompleted(currentStep);
    setCurrentStep((current) => Math.min(current + 1, inquiryStepTitles.length - 1));
  };

  const goToPreviousStep = () => {
    const fromStep = getInquiryAnalyticsStep(currentStep);
    const toStep = getInquiryAnalyticsStep(Math.max(currentStep - 1, 0));

    trackAnalyticsEvent("inquiry_back_clicked", {
      form_version: INQUIRY_FORM_VERSION,
      from_step_id: fromStep.id,
      page_path: "/start-order",
      to_step_id: toStep.id,
    });
    setCurrentStep((current) => Math.max(current - 1, 0));
  };

  const goToStep = (stepIndex: number) => {
    if (stepIndex === currentStep) {
      return;
    }

    if (stepIndex < currentStep) {
      const fromStep = getInquiryAnalyticsStep(currentStep);
      const toStep = getInquiryAnalyticsStep(stepIndex);

      trackAnalyticsEvent("inquiry_back_clicked", {
        form_version: INQUIRY_FORM_VERSION,
        from_step_id: fromStep.id,
        page_path: "/start-order",
        to_step_id: toStep.id,
      });
      setCurrentStep(stepIndex);
      return;
    }

    for (let index = currentStep; index < stepIndex; index += 1) {
      attemptedStepsRef.current.add(index);
      const valid = validateStep(index);

      if (!valid) {
        setCurrentStep(index);
        return;
      }

      trackStepCompleted(index);
    }

    setCurrentStep(stepIndex);
  };

  const buildEmailFallbackHref = () => {
    const preparedValues = normalizeInquiryFormValues(values);
    const subject = encodeURIComponent(
      `The Sweet Fork inquiry for ${preparedValues.eventType || "my celebration"}`,
    );
    const selectedSummary =
      preparedValues.orderItems.length > 0
        ? preparedValues.orderItems
            .map(
              (item) =>
                `${getProductDisplayLabel(item.productType)}: ${formatSelectedItemSummary(item)}`,
            )
            .join("\n")
        : "No dessert selections yet";

    const body = encodeURIComponent(
      [
        "Hello,",
        "",
        "I started an inquiry on the website and would like to send the details by email.",
        "",
        `Event type: ${preparedValues.eventType || "Not set"}`,
        `Event date: ${preparedValues.eventDate || "Not set"}`,
        `Guest count: ${preparedValues.guestCount ?? "Not set"}`,
        `Fulfillment: ${preparedValues.fulfillmentMethod}`,
        `Delivery ZIP: ${preparedValues.deliveryZip ?? "Not needed / not set"}`,
        `Budget range: ${getBudgetRangeLabel(preparedValues.budgetRange)}`,
        `Budget flexibility: ${getBudgetFlexibilityLabel(preparedValues.budgetFlexibility)}`,
        "",
        "Desserts:",
        selectedSummary,
        "",
        `Color palette: ${preparedValues.colorPalette ?? "Not set"}`,
        `Inspiration notes: ${preparedValues.inspirationText ?? "Not set"}`,
        `Inspiration links: ${preparedValues.inspirationLinks.join(", ") || "None"}`,
        "",
        `Name: ${preparedValues.customerName || "Not set"}`,
        `Email: ${preparedValues.customerEmail || "Not set"}`,
        `Phone: ${preparedValues.customerPhone || "Not set"}`,
        `Preferred contact: ${preparedValues.preferredContact}`,
        `Instagram: ${preparedValues.instagramHandle ?? "Not set"}`,
        `How I heard about you: ${preparedValues.howDidYouHear ?? "Not set"}`,
        "",
        `Additional notes: ${preparedValues.additionalNotes ?? "None"}`,
      ].join("\n"),
    );

    return `mailto:thesweetfork@yahoo.com?subject=${subject}&body=${body}`;
  };

  const submitInquiryForm = async () => {
    setSubmitError(null);
    setErrors({});

    for (let stepIndex = 0; stepIndex < inquiryStepTitles.length; stepIndex += 1) {
      attemptedStepsRef.current.add(stepIndex);
      const valid = validateStep(stepIndex);

      if (!valid) {
        setCurrentStep(stepIndex);
        return;
      }
    }

    const preparedValues = normalizeInquiryFormValues(values);
    const result = inquirySchema.safeParse(preparedValues);

    if (!result.success) {
      const nextErrors = flattenIssues(result.error.issues);
      trackValidationErrors(findStepForErrors(nextErrors), nextErrors);
      shouldFocusErrorRef.current = true;
      setErrors(nextErrors);
      setCurrentStep(findStepForErrors(nextErrors));
      return;
    }

    if (!featureFlags.linkFallbackEnabled && preparedValues.inspirationLinks.length > 0) {
      const step = getInquiryAnalyticsStep(3);

      trackAnalyticsEvent("inquiry_validation_error", {
        error_code: "feature_disabled",
        field_id: "inspiration_links",
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        step_id: step.id,
        step_name: step.name,
        step_number: 4,
      });
      shouldFocusErrorRef.current = true;
      setErrors({
        inspirationLinks:
          "Reference links are turned off right now. Use notes instead.",
      });
      setCurrentStep(3);
      return;
    }

    if (!submissionAvailable) {
      trackAnalyticsEvent("inquiry_submission_error", {
        error_category: "submission_paused",
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
      });
      setSubmitError(
        "Online submission is paused. Use the email button below to send these details directly.",
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const payload = await submitInquiryRequest({
        honeypotValue,
        startedAt,
        values: result.data,
      });

      emitGenerateLeadAfterPersistence({
        confirmation: payload,
        emit: trackAnalyticsEvent,
        params: {
          budget_bucket: getBudgetBucket(preparedValues.budgetRange),
          delivery_method: preparedValues.fulfillmentMethod,
          has_inspiration_links: preparedValues.inspirationLinks.length > 0,
          lead_time_bucket: getLeadTimeBucket(preparedValues.eventDate),
          page_path: "/start-order",
          product_category:
            preparedValues.orderItems.length === 1
              ? getProductCategory(preparedValues.orderItems[0].productType)
              : "multiple",
          selected_product_count: preparedValues.orderItems.length,
        },
        session: analyticsSessionRef.current,
      });
      clearStoredWizardDraft();
      setSubmissionResult(payload);
    } catch (error) {
      trackAnalyticsEvent("inquiry_submission_error", {
        error_category: "submission_failed",
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
      });
      setSubmitError(getSafeSubmissionErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const validateFullInquiry = () => {
    setSubmitError(null);
    setErrors({});

    for (let stepIndex = 0; stepIndex < inquiryStepTitles.length; stepIndex += 1) {
      attemptedStepsRef.current.add(stepIndex);
      const valid = validateStep(stepIndex);

      if (!valid) {
        setCurrentStep(stepIndex);
        return false;
      }
    }

    const result = inquirySchema.safeParse(normalizeInquiryFormValues(values));

    if (!result.success) {
      const nextErrors = flattenIssues(result.error.issues);
      shouldFocusErrorRef.current = true;
      setErrors(nextErrors);
      setCurrentStep(findStepForErrors(nextErrors));
      return false;
    }

    return true;
  };

  const handleEmailFallbackClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (validateFullInquiry()) {
      return;
    }

    event.preventDefault();
  };

  const selectedBudgetRangeOption = budgetRangeOptions.find(
    (option) => option.value === values.budgetRange,
  );
  const isBudgetFlexibilityOpen =
    showBudgetFlexibility || Boolean(errors.budgetFlexibility);

  const currentStepPanel = (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 rounded-[1.25rem] border px-3.5 py-2.5 transition-colors duration-300 sm:block sm:rounded-[1.8rem] sm:px-5 sm:py-5",
        hasStarted ? "border-charcoal/10 bg-cream/65 lg:px-5 lg:py-3.5" : "border-charcoal/8 bg-white",
      )}
    >
      <p className="hidden text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45 sm:block">
        Current step
      </p>
      <p
        ref={stepHeadingRef}
        tabIndex={-1}
        className={cn(
          "font-serif tracking-[-0.03em] text-charcoal focus:outline-none sm:tracking-[-0.04em]",
          hasStarted
            ? "text-[1.35rem] leading-none sm:mt-2 sm:text-3xl lg:text-[1.55rem]"
            : "text-[1.35rem] leading-none sm:mt-3 sm:text-3xl",
        )}
      >
        {inquiryStepTitles[currentStep]}
      </p>
      <p
        className={cn(
          "hidden text-sm text-charcoal/65 sm:mt-2 sm:block",
          hasStarted ? "leading-6 lg:hidden" : "leading-7",
        )}
      >
        {inquiryStepDescriptions[currentStep]}
      </p>
      <p
        className={cn(
          "shrink-0 text-xs font-medium text-charcoal/65 sm:mt-2 sm:text-sm sm:font-normal",
          hasStarted ? "leading-5 sm:leading-6 lg:mt-1.5" : "leading-5 sm:leading-7",
        )}
      >
        Step {currentStep + 1} of {inquiryStepTitles.length}
      </p>
    </div>
  );

  if (submissionResult) {
    return (
      <section ref={successTopRef} className="section-shell pb-20">
        <div className="grain-surface overflow-hidden rounded-[2.4rem] border border-charcoal/10 bg-white p-8 shadow-soft sm:p-10 lg:p-12">
          <div className="max-w-3xl space-y-6">
            <Badge>Inquiry received</Badge>
            <div className="space-y-4">
              <h2 className="font-serif text-4xl tracking-[-0.04em] text-charcoal sm:text-5xl">
                Your celebration details are in.
              </h2>
              <p className="max-w-2xl text-base leading-8 text-charcoal/72">
                Your request was received under{" "}
                <span className="font-semibold text-charcoal">
                  {submissionResult.referenceCode}
                </span>
                . The Sweet Fork can now review the event scope, design direction, and timing
                before sending the next reply.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-[1.8rem] border border-charcoal/8 bg-cream/70 p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                  Event date
                </p>
                <p className="mt-3 text-lg font-medium text-charcoal">
                  {normalizedValues.eventDate
                    ? formatDate(normalizedValues.eventDate)
                    : "To be confirmed"}
                </p>
              </div>
              <div className="rounded-[1.8rem] border border-charcoal/8 bg-cream/70 p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                  Items included
                </p>
                <p className="mt-3 text-lg font-medium text-charcoal">
                  {normalizedValues.orderItems.length} selection
                  {normalizedValues.orderItems.length === 1 ? "" : "s"}
                </p>
              </div>
              <div className="rounded-[1.8rem] border border-charcoal/8 bg-cream/70 p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                  Fulfillment
                </p>
                <p className="mt-3 text-lg font-medium text-charcoal capitalize">
                  {normalizedValues.fulfillmentMethod}
                </p>
              </div>
            </div>

            <div className="rounded-[2rem] border border-charcoal/8 bg-charcoal px-6 py-6 text-ivory">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold/70">
                What happens next
              </p>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <div>
                  <p className="font-medium">1. Review</p>
                  <p className="mt-1 text-sm leading-7 text-ivory/70">
                  The order details, selected desserts, and inspiration references are reviewed
                  together.
                </p>
              </div>
              <div>
                <p className="font-medium">2. Quote</p>
                <p className="mt-1 text-sm leading-7 text-ivory/70">
                  A quote and next-step details are prepared around the design, servings, timing,
                  and delivery needs.
                </p>
              </div>
              <div>
                <p className="font-medium">3. Reserve</p>
                <p className="mt-1 text-sm leading-7 text-ivory/70">
                  Once the quote is approved, a deposit secures the order date.
                </p>
              </div>
            </div>
          </div>
        </div>
        </div>
      </section>
    );
  }

  return (
    <section ref={wizardTopRef} className="section-shell pb-20">
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <div
          ref={wizardCardRef}
          className="grain-surface overflow-hidden rounded-[2.4rem] border border-charcoal/10 bg-white shadow-soft [&_input]:text-base [&_select]:text-base [&_textarea]:text-base sm:[&_input]:text-sm sm:[&_select]:text-sm sm:[&_textarea]:text-sm"
        >
          <div
            className={cn(
              "border-b border-charcoal/8 px-4 py-3.5 transition-[padding,background-color] duration-300 sm:px-8 sm:py-5",
              hasStarted ? "bg-white/92" : "bg-cream/70 sm:py-6",
            )}
          >
            <div className="flex flex-col gap-2.5 sm:gap-4">
              <div
                className={cn(
                  "flex flex-col gap-2.5 sm:gap-4",
                  hasStarted && "lg:flex-row lg:items-start lg:justify-between lg:gap-6",
                )}
              >
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <Badge>Custom dessert inquiry</Badge>
                  <p
                    className={cn(
                      "text-sm text-charcoal/60",
                      !hasStarted && "hidden sm:block",
                    )}
                  >
                    {hasStarted
                      ? "You can go back anytime to update your answers before submitting."
                      : "Tell us what you are planning."}
                  </p>
                </div>
                {hasStarted ? <div className="lg:w-[18rem] lg:flex-none">{currentStepPanel}</div> : null}
              </div>

              {galleryContext ? (
                <div className="rounded-[1.4rem] border border-gold/25 bg-cream/60 px-4 py-4 sm:px-5">
                  <p className="eyebrow-label">Your gallery inspiration · {galleryContext.productLabel}</p>
                  <p className="mt-2 font-serif text-2xl leading-tight text-charcoal">{galleryContext.title}</p>
                  <p className="mt-2 text-sm leading-6 text-charcoal/70">
                    Add this reference to your inquiry, then tell us what you would like to make your own.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <Button type="button" onClick={addGalleryInspiration} disabled={galleryContextAdded}>
                      {galleryContextAdded ? "Added to your inquiry" : "Add this inspiration"}
                    </Button>
                    <button type="button" className="min-h-11 rounded-full px-3 text-sm text-charcoal/70 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60" onClick={() => {
                      clearGalleryInquirySelection();
                      setGalleryContext(null);
                      setGalleryContextMessage("");
                    }}>
                      Dismiss
                    </button>
                  </div>
                  <p role="status" className="mt-2 text-sm leading-6 text-charcoal/75">{galleryContextMessage}</p>
                </div>
              ) : null}

              {!submissionAvailable ? (
                <div className="rounded-[1.4rem] border border-gold/28 bg-gold/10 px-4 py-3 text-sm leading-6 text-charcoal/72">
                  <p className="font-medium text-charcoal">Online submission is paused.</p>
                  <p className="mt-1">
                    {submissionUnavailableMessage ??
                      "You can still prepare your inquiry details here, then email The Sweet Fork directly from the review step."}
                  </p>
                </div>
              ) : catalogSource === "fallback" ? (
                <div className="rounded-[1.4rem] border border-charcoal/10 bg-cream/70 px-4 py-3 text-sm leading-6 text-charcoal/68">
                  Dessert options are available while The Sweet Fork refreshes a few menu details.
                </div>
              ) : null}

              {!hasStarted ? (
                <div className="grid gap-2.5 sm:gap-4 lg:grid-cols-[1.15fr_0.85fr] lg:items-end">
                  <div className="min-w-0 space-y-1.5 sm:space-y-3">
                    <h2 className="font-serif text-[1.45rem] leading-[1.08] tracking-[-0.03em] text-charcoal sm:text-5xl sm:leading-tight sm:tracking-[-0.04em]">
                      Tell us about your order so we can prepare a custom quote.
                    </h2>
                    <p className="text-xs font-medium text-charcoal/65 sm:hidden">
                      Takes ~2 minutes · 5 short steps
                    </p>
                    <p className="hidden max-w-2xl text-[0.95rem] leading-7 text-charcoal/70 sm:block sm:text-base sm:leading-8">
                      Takes 2–3 minutes across 5 short steps. Choose your desserts, share your
                      event date, share style inspiration, and tell us the best way to reach you.
                      We&apos;ll review the details and follow up with next steps.
                    </p>
                  </div>
                  {currentStepPanel}
                </div>
              ) : null}

              <div className="space-y-1.5 sm:space-y-3">
                <p className="sr-only" aria-live="polite">
                  Step {currentStep + 1} of {inquiryStepTitles.length}: {inquiryStepTitles[currentStep]}.{" "}
                  {inquiryStepDescriptions[currentStep]}
                </p>
                <div className="flex items-center justify-between gap-3 text-[11px] uppercase tracking-[0.16em] text-charcoal/55 sm:text-xs sm:tracking-[0.18em] sm:text-charcoal/45">
                  <span>Progress</span>
                  <span>{progressPercentage}% complete</span>
                </div>
                <div
                  aria-label="Inquiry progress"
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={progressPercentage}
                  role="progressbar"
                  className="h-1.5 overflow-hidden rounded-full bg-charcoal/8 sm:h-2"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-gold to-charcoal"
                    style={{ width: `${progressPercentage}%` }}
                  />
                </div>
                <p className="text-xs text-charcoal/62 sm:text-sm sm:text-charcoal/58">
                  Fields marked <span className="font-medium text-rose-700" aria-label="required">*</span> are needed for a tailored quote.
                </p>
              </div>

              <div
                className="grid grid-cols-5 gap-1.5 pb-0.5 lg:flex lg:gap-3 lg:overflow-visible lg:pb-0"
                role="list"
                aria-label="Inquiry steps"
              >
                {inquiryStepTitles.map((title, index) => (
                  <StepMarker
                    key={title}
                    active={currentStep === index}
                    canSelect={index <= currentStep}
                    complete={index < currentStep}
                    description={inquiryStepDescriptions[index]}
                    index={index}
                    onSelect={() => goToStep(index)}
                    title={title}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="px-4 py-4 sm:px-8 sm:py-10">
            <div ref={stepViewportRef} className="scroll-mt-24 sm:scroll-mt-28" />
            <StepAlert
              message={stepHasError ? getStepErrorMessage(currentStep) : undefined}
            />
            <div className="sr-only" aria-hidden="true">
              <label htmlFor="website">Leave this field empty</label>
              <input
                id="website"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={honeypotValue}
                onChange={(event) => setHoneypotValue(event.target.value)}
              />
            </div>
            {currentStep === 0 ? (
              <div className="flex flex-col gap-4 sm:gap-8">
                <div className="hidden gap-3 rounded-[2rem] border border-charcoal/8 bg-cream/60 p-4 sm:grid sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                      Event details
                    </p>
                    <p className="text-sm leading-7 text-charcoal/68">
                      Start with the event details so the dessert plan and quote begin with the
                      right context.
                    </p>
                  </div>
                  <CalendarDays className="h-6 w-6 text-charcoal/45" />
                </div>

                <div>
                  <FieldLabel htmlFor="event-type" required>
                    What are you celebrating?
                  </FieldLabel>
                  <Input
                    id="event-type"
                    ref={registerFieldRef("eventType")}
                    value={values.eventType}
                    onChange={(event) => setFieldValue("eventType", event.target.value)}
                    onBlur={() => validateStepOnBlur(0)}
                    enterKeyHint="next"
                    placeholder="Birthday, wedding, shower, launch, holiday gathering..."
                    className={getFieldErrorClass(errors.eventType)}
                    required
                    aria-required="true"
                    aria-describedby={
                      errors.eventType ? getErrorDescriptionId("eventType") : undefined
                    }
                    aria-invalid={Boolean(errors.eventType)}
                  />
                  <InlineError id={getErrorDescriptionId("eventType")} message={errors.eventType} />
                  <div className="mt-2.5 flex flex-wrap gap-1.5 sm:mt-3 sm:gap-2">
                    {eventTypeSuggestions.map((suggestion) => (
                      <SelectionButton
                        key={suggestion}
                        active={values.eventType.toLowerCase() === suggestion.toLowerCase()}
                        onClick={() => setFieldValue("eventType", suggestion)}
                      >
                        {suggestion}
                      </SelectionButton>
                    ))}
                  </div>
                </div>

                <div className="grid gap-4 sm:gap-6 md:grid-cols-2">
                  <div className="min-w-0">
                    <FieldLabel htmlFor="event-date" required>
                      Event date
                    </FieldLabel>
                    <Input
                      id="event-date"
                      ref={registerFieldRef("eventDate")}
                      type="date"
                      value={values.eventDate}
                      onChange={(event) => setFieldValue("eventDate", event.target.value)}
                      onBlur={() => validateStepOnBlur(0)}
                      onKeyDown={(event) => {
                        if ((event.key === "Enter" || event.key === " ") && "showPicker" in event.currentTarget) {
                          try {
                            event.currentTarget.showPicker?.();
                            event.preventDefault();
                          } catch {
                            // Preserve the native keyboard behavior when showPicker is unavailable.
                          }
                        }
                      }}
                      min={minimumEventDate}
                      className={getFieldErrorClass(errors.eventDate)}
                      required
                      aria-required="true"
                      aria-describedby={getDescribedBy(
                        "event-date-hint",
                        errors.eventDate && getErrorDescriptionId("eventDate"),
                      )}
                      aria-invalid={Boolean(errors.eventDate)}
                    />
                    <p id="event-date-hint" className="mt-1.5 text-xs leading-5 text-charcoal/60 sm:mt-2 sm:text-sm">
                      Choose a future date. The Sweet Fork reviews inquiry timing in Mountain Time.
                    </p>
                    <InlineError id={getErrorDescriptionId("eventDate")} message={errors.eventDate} />
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor="guest-count">
                      Guest count <span className="font-normal text-charcoal/60">(optional)</span>
                    </Label>
                    <Input
                      id="guest-count"
                      ref={registerFieldRef("guestCount")}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={MAX_GUEST_COUNT}
                      step={1}
                      value={values.guestCount ?? ""}
                      onChange={(event) => setNumericValue("guestCount", event.target.value)}
                      onBlur={() => validateStepOnBlur(0)}
                      enterKeyHint="next"
                      placeholder="Approximate number of guests"
                      className={getFieldErrorClass(errors.guestCount)}
                      aria-describedby={
                        errors.guestCount ? getErrorDescriptionId("guestCount") : undefined
                      }
                      aria-invalid={Boolean(errors.guestCount)}
                    />
                    <InlineError id={getErrorDescriptionId("guestCount")} message={errors.guestCount} />
                  </div>
                </div>

                <div className="grid gap-4 sm:gap-6 lg:grid-cols-[0.92fr_1.08fr]">
                  <div className="space-y-2.5 sm:space-y-3">
                    <FieldLabel id="fulfillment-type-label" required>Fulfillment type</FieldLabel>
                    <div
                      className="grid grid-cols-2 gap-2.5 sm:gap-3"
                      role="group"
                      aria-labelledby="fulfillment-type-label"
                      aria-describedby={
                        errors.fulfillmentMethod
                          ? getErrorDescriptionId("fulfillmentMethod")
                          : undefined
                      }
                    >
                      <SelectionButton
                        active={values.fulfillmentMethod === "pickup"}
                        onClick={() => setFieldValue("fulfillmentMethod", "pickup")}
                        className="min-h-11 text-center"
                      >
                        Pickup
                      </SelectionButton>
                      <SelectionButton
                        active={values.fulfillmentMethod === "delivery"}
                        onClick={() => setFieldValue("fulfillmentMethod", "delivery")}
                        className="min-h-11 text-center"
                      >
                        Delivery
                      </SelectionButton>
                    </div>
                    <InlineError
                      id={getErrorDescriptionId("fulfillmentMethod")}
                      message={errors.fulfillmentMethod}
                    />
                  </div>

                  <div>
                    <Label htmlFor="delivery-zip">Delivery ZIP</Label>
                    <Input
                      id="delivery-zip"
                      ref={registerFieldRef("deliveryZip")}
                      inputMode="numeric"
                      autoComplete="postal-code"
                      value={values.deliveryZip ?? ""}
                      onChange={(event) => setFieldValue("deliveryZip", event.target.value)}
                      onBlur={() => validateStepOnBlur(0)}
                      enterKeyHint="next"
                      placeholder={
                        values.fulfillmentMethod === "delivery"
                          ? "Required for delivery requests"
                          : "Only needed if delivery is selected"
                      }
                      pattern="\\d{5}(?:-\\d{4})?"
                      maxLength={10}
                      className={getFieldErrorClass(errors.deliveryZip)}
                      aria-describedby={
                        errors.deliveryZip ? getErrorDescriptionId("deliveryZip") : undefined
                      }
                      aria-invalid={Boolean(errors.deliveryZip)}
                    />
                    <InlineError id={getErrorDescriptionId("deliveryZip")} message={errors.deliveryZip} />
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <FieldLabel id="budget-range-label" required>Comfortable budget range</FieldLabel>
                    <div
                      className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
                      role="group"
                      aria-labelledby="budget-range-label"
                      aria-describedby={getDescribedBy(
                        selectedBudgetRangeOption && "budget-range-note",
                        errors.budgetRange && getErrorDescriptionId("budgetRange"),
                      )}
                    >
                      {budgetRangeOptions.map((option, index) => {
                        const selected = values.budgetRange === option.value;
                        const isLastOdd =
                          index === budgetRangeOptions.length - 1 &&
                          budgetRangeOptions.length % 2 === 1;

                        return (
                          <button
                            key={option.value}
                            type="button"
                            ref={index === 0 ? registerFieldRef("budgetRange") : undefined}
                            aria-pressed={selected}
                            className={cn(
                              "min-h-11 rounded-full border px-2.5 py-2 text-center text-[13px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50 sm:px-4 sm:text-sm",
                              isLastOdd && "col-span-2 sm:col-span-1",
                              selected
                                ? "border-charcoal bg-charcoal text-ivory"
                                : "border-charcoal/12 bg-white text-charcoal hover:border-charcoal/30",
                              errors.budgetRange && "border-rose-300 bg-rose-50/70",
                            )}
                            onClick={() => setFieldValue("budgetRange", option.value)}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                    {selectedBudgetRangeOption ? (
                      <p
                        id="budget-range-note"
                        className="mt-2 text-xs leading-5 text-charcoal/65 sm:text-sm sm:leading-6"
                      >
                        {selectedBudgetRangeOption.note}
                      </p>
                    ) : null}
                    <InlineError
                      id={getErrorDescriptionId("budgetRange")}
                      message={errors.budgetRange}
                    />
                  </div>

                  <div className="rounded-[1.25rem] border border-charcoal/10 bg-cream/40 px-3.5 py-2 sm:rounded-[1.5rem] sm:px-4 sm:py-2.5">
                    <button
                      type="button"
                      aria-expanded={isBudgetFlexibilityOpen}
                      aria-controls="budget-flexibility-panel"
                      onClick={() => setShowBudgetFlexibility((current) => !current)}
                      className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50"
                    >
                      <span className="min-w-0">
                        <span id="budget-flexibility-label" className="font-medium text-charcoal">
                          Budget flexibility
                        </span>
                        <span className="font-medium text-charcoal">:</span>{" "}
                        <span className="text-charcoal/70">
                          {getBudgetFlexibilityLabel(values.budgetFlexibility)}
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-charcoal/65">
                        <span>{isBudgetFlexibilityOpen ? "Hide" : "Change"}</span>
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            "h-4 w-4 transition-transform duration-200",
                            isBudgetFlexibilityOpen && "rotate-180",
                          )}
                        />
                      </span>
                    </button>

                    <div
                      id="budget-flexibility-panel"
                      hidden={!isBudgetFlexibilityOpen}
                      className={cn(
                        "mt-2.5 border-t border-charcoal/8 pt-3",
                        !isBudgetFlexibilityOpen && "hidden",
                      )}
                    >
                      <div
                        className="grid gap-2.5 md:grid-cols-3"
                        role="group"
                        aria-labelledby="budget-flexibility-label"
                        aria-describedby={
                          errors.budgetFlexibility
                            ? getErrorDescriptionId("budgetFlexibility")
                            : undefined
                        }
                      >
                        {budgetFlexibilityOptions.map((option, index) => (
                          <button
                            key={option.value}
                            type="button"
                            ref={index === 0 ? registerFieldRef("budgetFlexibility") : undefined}
                            aria-pressed={values.budgetFlexibility === option.value}
                            className={cn(
                              "rounded-[1.25rem] border px-3.5 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50",
                              values.budgetFlexibility === option.value
                                ? "border-charcoal bg-charcoal text-ivory"
                                : "border-charcoal/10 bg-white hover:border-charcoal/30",
                              errors.budgetFlexibility && "border-rose-300 bg-rose-50/70",
                            )}
                            onClick={() => {
                              setShowBudgetFlexibility(true);
                              setFieldValue("budgetFlexibility", option.value);
                            }}
                          >
                            <p className="text-sm font-semibold">{option.label}</p>
                            <p
                              className={cn(
                                "mt-1 text-xs leading-5 sm:text-sm sm:leading-6",
                                values.budgetFlexibility === option.value
                                  ? "text-ivory/75"
                                  : "text-charcoal/65",
                              )}
                            >
                              {option.note}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>

                    <InlineError
                      id={getErrorDescriptionId("budgetFlexibility")}
                      message={errors.budgetFlexibility}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {currentStep === 1 ? (
              <div className="space-y-6 sm:space-y-8">
                <div className="grid gap-3 rounded-[2rem] border border-charcoal/8 bg-cream/60 p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                      Product mix
                    </p>
                    <p className="text-sm leading-7 text-charcoal/68">
                      Select every sweet you want The Sweet Fork to consider for this event. One
                      inquiry can cover the full dessert story.
                    </p>
                  </div>
                  <PartyPopper className="h-6 w-6 text-charcoal/45" />
                </div>

                <div
                  className="grid gap-4 md:grid-cols-2"
                  role="group"
                  aria-label="Dessert selections"
                  aria-describedby={errors.orderItems ? getErrorDescriptionId("orderItems") : undefined}
                >
                  {catalog.map((product, index) => {
                    const selected = selectedItems.some(
                      (item) => item.productType === product.productType,
                    );

                    return (
                      <button
                        key={product.productType}
                        type="button"
                        ref={index === 0 ? registerFieldRef("orderItems") : undefined}
                        aria-pressed={selected}
                        className={cn(
                          "rounded-[1.9rem] border p-4 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50 sm:p-5",
                          selected
                            ? "border-charcoal bg-charcoal text-ivory"
                            : "border-charcoal/10 bg-white hover:border-charcoal/30",
                          errors.orderItems && "border-rose-300 bg-rose-50/70 text-charcoal",
                        )}
                        onClick={() => toggleProductSelection(product.productType)}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="font-serif text-[1.7rem] tracking-[-0.04em] sm:text-3xl">
                            {product.name}
                          </p>
                          <div className="flex items-center gap-2">
                            {product.requiresConsultation ? (
                              <Badge
                                className={cn(
                                  selected
                                    ? "border-gold/30 bg-gold/12 text-ivory"
                                    : undefined,
                                )}
                              >
                                Consultation-led
                              </Badge>
                            ) : null}
                            {selected ? (
                              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-ivory text-charcoal">
                                <Check className="h-4 w-4" />
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <p
                          className={cn(
                            "mt-3 text-sm leading-7",
                            selected ? "text-ivory/72" : "text-charcoal/68",
                          )}
                        >
                          {product.shortDescription}
                        </p>
                        <div className="mt-5 flex items-center justify-between gap-4">
                          <p
                            className={cn(
                              "text-sm font-medium",
                              selected ? "text-ivory" : "text-charcoal/70",
                            )}
                          >
                            {selected ? "Included in your inquiry" : "Add to inquiry"}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <InlineError id={getErrorDescriptionId("orderItems")} message={errors.orderItems} />
              </div>
            ) : null}

            {currentStep === 2 ? (
              <div className="space-y-6 sm:space-y-8">
                <div className="grid gap-3 rounded-[2rem] border border-charcoal/8 bg-cream/60 p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                      Item details
                    </p>
                    <p className="text-sm leading-7 text-charcoal/68">
                      Each selected product gets its own detail panel so the quote can reflect
                      counts, servings, finish preferences, and design direction cleanly.
                    </p>
                  </div>
                  <Sparkles className="h-6 w-6 text-charcoal/45" />
                </div>

                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {selectedItems.map((item) => {
                    const ready = inquiryItemDetailsSchema.safeParse({
                      orderItems: [item],
                    }).success;

                    return (
                      <button
                        key={item.productType}
                        type="button"
                        aria-pressed={activeItem?.productType === item.productType}
                        className={cn(
                          "w-full rounded-[1.35rem] border px-4 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50",
                          activeItem?.productType === item.productType
                            ? "border-charcoal bg-charcoal text-ivory"
                            : "border-charcoal/10 bg-white text-charcoal",
                        )}
                        onClick={() => setActiveItemType(item.productType)}
                      >
                        <div className="flex min-w-0 items-center justify-between gap-3">
                          <p className="min-w-0 text-sm font-medium">
                            {catalogMap[item.productType]?.name ?? getProductDisplayLabel(item.productType)}
                          </p>
                          {activeItem?.productType === item.productType ? (
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ivory text-charcoal">
                              <Check className="h-3.5 w-3.5" />
                            </span>
                          ) : null}
                        </div>
                        <p
                          className={cn(
                            "mt-1 text-xs uppercase tracking-[0.16em]",
                            activeItem?.productType === item.productType
                              ? "text-gold/75"
                              : ready
                                ? "text-charcoal/50"
                                : "text-rose-700",
                          )}
                        >
                          {ready ? "Ready" : "Needs details"}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-[1.6rem] border border-charcoal/8 bg-cream/45 px-4 py-4 text-sm leading-7 text-charcoal/66">
                  Counts or servings marked <span className="font-medium text-rose-700" aria-label="required">*</span> are needed before The Sweet Fork can review that item confidently.
                </div>

                {activeItem ? (
                  <div className="space-y-6 rounded-[2rem] border border-charcoal/10 bg-white p-5 shadow-soft sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                          Active selection
                        </p>
                        <h3 className="mt-2 font-serif text-[2rem] tracking-[-0.04em] text-charcoal sm:text-4xl">
                          {catalogMap[activeItem.productType]?.name ??
                            getProductDisplayLabel(activeItem.productType)}
                        </h3>
                      </div>
                      {catalogMap[activeItem.productType]?.requiresConsultation ? (
                        <Badge>Consultation-led</Badge>
                      ) : null}
                    </div>

                    {(activeItem.productType === "custom-cake" ||
                      activeItem.productType === "wedding-cake") && (
                      <div className="grid gap-6 md:grid-cols-2">
                        <div>
                          <FieldLabel htmlFor={`${activeItem.productType}-servings`} required>
                            Estimated servings
                          </FieldLabel>
                          <Input
                            id={`${activeItem.productType}-servings`}
                            ref={(element) => {
                              registerFieldRef(itemPath(activeItem.productType, "servings"))(element);
                              if (activeItem.productType === "wedding-cake") {
                                registerFieldRef(itemPath(activeItem.productType, "weddingServings"))(element);
                              }
                            }}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={MAX_ORDER_ITEM_COUNT}
                            step={1}
                            value={
                              activeItem.productType === "wedding-cake"
                                ? activeItem.weddingServings ?? activeItem.servings ?? ""
                                : activeItem.servings ?? ""
                            }
                            onBlur={() => validateStepOnBlur(2)}
                            onChange={(event) =>
                              updateOrderItem(activeItem.productType, {
                                servings:
                                  activeItem.productType === "wedding-cake"
                                    ? undefined
                                    : event.target.value === ""
                                      ? undefined
                                      : Number(event.target.value),
                                weddingServings:
                                  activeItem.productType === "wedding-cake"
                                    ? event.target.value === ""
                                      ? undefined
                                      : Number(event.target.value)
                                    : undefined,
                              })
                            }
                            placeholder="How many servings do you need?"
                            required
                            aria-required="true"
                            className={getFieldErrorClass(
                              errors[itemPath(activeItem.productType, "servings")],
                              errors[itemPath(activeItem.productType, "weddingServings")],
                            )}
                            aria-describedby={
                              errors[itemPath(activeItem.productType, "servings")] ||
                              errors[itemPath(activeItem.productType, "weddingServings")]
                                ? getErrorDescriptionId(itemPath(activeItem.productType, "servings"))
                                : undefined
                            }
                            aria-invalid={Boolean(
                              errors[itemPath(activeItem.productType, "servings")] ||
                                errors[itemPath(activeItem.productType, "weddingServings")],
                            )}
                          />
                          <InlineError
                            id={getErrorDescriptionId(itemPath(activeItem.productType, "servings"))}
                            message={
                              errors[itemPath(activeItem.productType, "servings")] ??
                              errors[itemPath(activeItem.productType, "weddingServings")]
                            }
                          />
                        </div>
                        <div>
                          <Label htmlFor={`${activeItem.productType}-tiers`}>Tier count</Label>
                          <Input
                            id={`${activeItem.productType}-tiers`}
                            ref={registerFieldRef(itemPath(activeItem.productType, "tiers"))}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={6}
                            step={1}
                            value={activeItem.tiers ?? ""}
                            onBlur={() => validateStepOnBlur(2)}
                            onChange={(event) =>
                              updateOrderItem(activeItem.productType, {
                                tiers:
                                  event.target.value === ""
                                    ? undefined
                                    : Number(event.target.value),
                              })
                            }
                            placeholder="Optional"
                            className={getFieldErrorClass(errors[itemPath(activeItem.productType, "tiers")])}
                          />
                          <InlineError
                            message={errors[itemPath(activeItem.productType, "tiers")]}
                          />
                        </div>
                        <div>
                          <Label htmlFor={`${activeItem.productType}-shape`}>Shape</Label>
                          <Select
                            id={`${activeItem.productType}-shape`}
                            ref={registerFieldRef(itemPath(activeItem.productType, "shape"))}
                            value={activeItem.shape ?? ""}
                            onChange={(event) =>
                              updateOrderItem(activeItem.productType, {
                                shape:
                                  event.target.value === ""
                                    ? undefined
                                    : (event.target.value as InquiryProductItem["shape"]),
                              })
                            }
                            className={getFieldErrorClass(errors[itemPath(activeItem.productType, "shape")])}
                          >
                            <option value="">Select a shape</option>
                            {cakeShapeOptions.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div>
                          <Label htmlFor={`${activeItem.productType}-icing`}>Finish style</Label>
                          <Select
                            id={`${activeItem.productType}-icing`}
                            ref={registerFieldRef(itemPath(activeItem.productType, "icingStyle"))}
                            value={activeItem.icingStyle ?? ""}
                            onChange={(event) =>
                              updateOrderItem(activeItem.productType, {
                                icingStyle:
                                  event.target.value === ""
                                    ? undefined
                                    : (event.target.value as InquiryProductItem["icingStyle"]),
                              })
                            }
                            className={getFieldErrorClass(errors[itemPath(activeItem.productType, "icingStyle")])}
                          >
                            <option value="">Select a finish</option>
                            {icingStyleOptions.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                        </div>
                      </div>
                    )}

                    {activeItem.productType === "cupcakes" && (
                      <div>
                        <FieldLabel htmlFor="cupcake-count" required>
                          Cupcake count
                        </FieldLabel>
                        <Input
                          id="cupcake-count"
                          ref={registerFieldRef(itemPath(activeItem.productType, "cupcakeCount"))}
                          type="number"
                          inputMode="numeric"
                          min={12}
                          max={MAX_ORDER_ITEM_COUNT}
                          step={1}
                          value={activeItem.cupcakeCount ?? ""}
                          onBlur={() => validateStepOnBlur(2)}
                          onChange={(event) =>
                            updateOrderItem("cupcakes", {
                              cupcakeCount:
                                event.target.value === ""
                                  ? undefined
                                  : Number(event.target.value),
                            })
                          }
                          placeholder="24 or 48"
                          required
                          aria-required="true"
                          className={getFieldErrorClass(errors[itemPath(activeItem.productType, "cupcakeCount")])}
                          aria-describedby={
                            errors[itemPath(activeItem.productType, "cupcakeCount")]
                              ? getErrorDescriptionId(itemPath(activeItem.productType, "cupcakeCount"))
                              : undefined
                          }
                          aria-invalid={Boolean(
                            errors[itemPath(activeItem.productType, "cupcakeCount")],
                          )}
                        />
                        <InlineError
                          id={getErrorDescriptionId(itemPath(activeItem.productType, "cupcakeCount"))}
                          message={errors[itemPath(activeItem.productType, "cupcakeCount")]}
                        />
                      </div>
                    )}

                    {activeItem.productType === "sugar-cookies" && (
                      <div>
                        <FieldLabel htmlFor="cookie-count" required>
                          Cookie count
                        </FieldLabel>
                        <Input
                          id="cookie-count"
                          ref={registerFieldRef(itemPath(activeItem.productType, "cookieCount"))}
                          type="number"
                          inputMode="numeric"
                          min={12}
                          max={MAX_ORDER_ITEM_COUNT}
                          step={1}
                          value={activeItem.cookieCount ?? ""}
                          onBlur={() => validateStepOnBlur(2)}
                          onChange={(event) =>
                            updateOrderItem("sugar-cookies", {
                              cookieCount:
                                event.target.value === ""
                                  ? undefined
                                  : Number(event.target.value),
                            })
                          }
                          placeholder="24 or 48"
                          required
                          aria-required="true"
                          className={getFieldErrorClass(errors[itemPath(activeItem.productType, "cookieCount")])}
                          aria-describedby={
                            errors[itemPath(activeItem.productType, "cookieCount")]
                              ? getErrorDescriptionId(itemPath(activeItem.productType, "cookieCount"))
                              : undefined
                          }
                          aria-invalid={Boolean(
                            errors[itemPath(activeItem.productType, "cookieCount")],
                          )}
                        />
                        <InlineError
                          id={getErrorDescriptionId(itemPath(activeItem.productType, "cookieCount"))}
                          message={errors[itemPath(activeItem.productType, "cookieCount")]}
                        />
                      </div>
                    )}

                    {activeItem.productType === "macarons" && (
                      <div>
                        <FieldLabel htmlFor="macaron-count" required>
                          Macaron count
                        </FieldLabel>
                        <Input
                          id="macaron-count"
                          ref={registerFieldRef(itemPath(activeItem.productType, "macaronCount"))}
                          type="number"
                          inputMode="numeric"
                          min={12}
                          max={MAX_ORDER_ITEM_COUNT}
                          step={1}
                          value={activeItem.macaronCount ?? ""}
                          onBlur={() => validateStepOnBlur(2)}
                          onChange={(event) =>
                            updateOrderItem("macarons", {
                              macaronCount:
                                event.target.value === ""
                                  ? undefined
                                  : Number(event.target.value),
                            })
                          }
                          placeholder="24 or 48"
                          required
                          aria-required="true"
                          className={getFieldErrorClass(errors[itemPath(activeItem.productType, "macaronCount")])}
                          aria-describedby={
                            errors[itemPath(activeItem.productType, "macaronCount")]
                              ? getErrorDescriptionId(itemPath(activeItem.productType, "macaronCount"))
                              : undefined
                          }
                          aria-invalid={Boolean(
                            errors[itemPath(activeItem.productType, "macaronCount")],
                          )}
                        />
                        <InlineError
                          id={getErrorDescriptionId(itemPath(activeItem.productType, "macaronCount"))}
                          message={errors[itemPath(activeItem.productType, "macaronCount")]}
                        />
                      </div>
                    )}

                    {activeItem.productType === "diy-kit" && (
                      <div>
                        <FieldLabel htmlFor="kit-count" required>
                          Kit quantity
                        </FieldLabel>
                        <Input
                          id="kit-count"
                          ref={registerFieldRef(itemPath(activeItem.productType, "kitCount"))}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={MAX_ORDER_ITEM_COUNT}
                          step={1}
                          value={activeItem.kitCount ?? ""}
                          onBlur={() => validateStepOnBlur(2)}
                          onChange={(event) =>
                            updateOrderItem("diy-kit", {
                              kitCount:
                                event.target.value === ""
                                  ? undefined
                                  : Number(event.target.value),
                            })
                          }
                          placeholder="How many kits do you need?"
                          required
                          aria-required="true"
                          className={getFieldErrorClass(errors[itemPath(activeItem.productType, "kitCount")])}
                          aria-describedby={
                            errors[itemPath(activeItem.productType, "kitCount")]
                              ? getErrorDescriptionId(itemPath(activeItem.productType, "kitCount"))
                              : undefined
                          }
                          aria-invalid={Boolean(
                            errors[itemPath(activeItem.productType, "kitCount")],
                          )}
                        />
                        <InlineError
                          id={getErrorDescriptionId(itemPath(activeItem.productType, "kitCount"))}
                          message={errors[itemPath(activeItem.productType, "kitCount")]}
                        />
                      </div>
                    )}

                    <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
                      <ColorPaletteSelector
                        idPrefix={`${activeItem.productType}-item`}
                        maxLength={MAX_ITEM_COLOR_PALETTE_LENGTH}
                        value={activeItem.colorPalette}
                        onChange={(nextValue) =>
                          updateOrderItem(activeItem.productType, {
                            colorPalette: nextValue,
                          })
                        }
                        fieldRef={registerFieldRef(itemPath(activeItem.productType, "colorPalette"))}
                        error={errors[itemPath(activeItem.productType, "colorPalette")]}
                      />
                      <div>
                        <Label htmlFor={`${activeItem.productType}-topper`}>Topper or wording</Label>
                        <Textarea
                          id={`${activeItem.productType}-topper`}
                          ref={registerFieldRef(itemPath(activeItem.productType, "topperText"))}
                          value={activeItem.topperText ?? ""}
                          maxLength={240}
                          onChange={(event) =>
                            updateOrderItem(activeItem.productType, {
                              topperText: event.target.value,
                            })
                          }
                          placeholder="Optional wording, topper notes, or line breaks exactly as you want them considered"
                          className={cn(
                            "min-h-[120px]",
                            getFieldErrorClass(errors[itemPath(activeItem.productType, "topperText")]),
                          )}
                          aria-invalid={Boolean(errors[itemPath(activeItem.productType, "topperText")])}
                          aria-describedby={
                            errors[itemPath(activeItem.productType, "topperText")]
                              ? getErrorDescriptionId(itemPath(activeItem.productType, "topperText"))
                              : undefined
                          }
                        />
                        <InlineError
                          id={getErrorDescriptionId(itemPath(activeItem.productType, "topperText"))}
                          message={errors[itemPath(activeItem.productType, "topperText")]}
                        />
                      </div>
                    </div>

                    <div className="grid gap-6 lg:grid-cols-2">
                      <div>
                        <Label htmlFor={`${activeItem.productType}-flavor`}>Flavor notes</Label>
                        <Textarea
                          id={`${activeItem.productType}-flavor`}
                          ref={registerFieldRef(itemPath(activeItem.productType, "flavorNotes"))}
                          value={activeItem.flavorNotes ?? ""}
                          maxLength={600}
                          onChange={(event) =>
                            updateOrderItem(activeItem.productType, {
                              flavorNotes: event.target.value,
                            })
                          }
                          placeholder="Favorite flavors, fillings, or ingredients to highlight"
                          className={cn(
                            "min-h-[120px]",
                            getFieldErrorClass(errors[itemPath(activeItem.productType, "flavorNotes")]),
                          )}
                          aria-invalid={Boolean(errors[itemPath(activeItem.productType, "flavorNotes")])}
                          aria-describedby={
                            errors[itemPath(activeItem.productType, "flavorNotes")]
                              ? getErrorDescriptionId(itemPath(activeItem.productType, "flavorNotes"))
                              : undefined
                          }
                        />
                        <InlineError
                          id={getErrorDescriptionId(itemPath(activeItem.productType, "flavorNotes"))}
                          message={errors[itemPath(activeItem.productType, "flavorNotes")]}
                        />
                      </div>
                      <div>
                        <Label htmlFor={`${activeItem.productType}-design`}>Design notes</Label>
                        <Textarea
                          id={`${activeItem.productType}-design`}
                          ref={registerFieldRef(itemPath(activeItem.productType, "designNotes"))}
                          value={activeItem.designNotes ?? ""}
                          maxLength={1200}
                          onChange={(event) =>
                            updateOrderItem(activeItem.productType, {
                              designNotes: event.target.value,
                            })
                          }
                          placeholder="Overall direction, motifs, florals, finish, packaging, or styling cues"
                          className={cn(
                            "min-h-[120px]",
                            getFieldErrorClass(errors[itemPath(activeItem.productType, "designNotes")]),
                          )}
                          aria-invalid={Boolean(errors[itemPath(activeItem.productType, "designNotes")])}
                          aria-describedby={
                            errors[itemPath(activeItem.productType, "designNotes")]
                              ? getErrorDescriptionId(itemPath(activeItem.productType, "designNotes"))
                              : undefined
                          }
                        />
                        <InlineError
                          id={getErrorDescriptionId(itemPath(activeItem.productType, "designNotes"))}
                          message={errors[itemPath(activeItem.productType, "designNotes")]}
                        />
                      </div>
                    </div>

                    <div>
                      <Label htmlFor={`${activeItem.productType}-inspiration`}>
                        Item-specific inspiration notes
                      </Label>
                      <Textarea
                        id={`${activeItem.productType}-inspiration`}
                        ref={registerFieldRef(itemPath(activeItem.productType, "inspirationNotes"))}
                        value={activeItem.inspirationNotes ?? ""}
                        maxLength={MAX_INSPIRATION_NOTES_LENGTH}
                        onChange={(event) =>
                          updateOrderItem(activeItem.productType, {
                            inspirationNotes: event.target.value,
                          })
                        }
                        placeholder="Anything about this item that should stand out in the proposal"
                        className={cn(
                          "min-h-[120px]",
                          getFieldErrorClass(errors[itemPath(activeItem.productType, "inspirationNotes")]),
                        )}
                        aria-invalid={Boolean(errors[itemPath(activeItem.productType, "inspirationNotes")])}
                        aria-describedby={getDescribedBy(
                          `${activeItem.productType}-inspiration-count`,
                          errors[itemPath(activeItem.productType, "inspirationNotes")] && getErrorDescriptionId(itemPath(activeItem.productType, "inspirationNotes")),
                        )}
                      />
                      <p id={`${activeItem.productType}-inspiration-count`} className="mt-2 text-xs leading-6 text-charcoal/65">
                        {activeItem.inspirationNotes?.length ?? 0} of {MAX_INSPIRATION_NOTES_LENGTH} characters.
                      </p>
                      <InlineError
                        id={getErrorDescriptionId(itemPath(activeItem.productType, "inspirationNotes"))}
                        message={errors[itemPath(activeItem.productType, "inspirationNotes")]}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {currentStep === 3 ? (
              <div className="space-y-6 sm:space-y-8">
                <div className="grid gap-3 rounded-[2rem] border border-charcoal/8 bg-cream/60 p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                      Style & inspiration
                    </p>
                    <p className="text-sm leading-7 text-charcoal/68">
                      Share publicly accessible inspiration links or describe the look you have in mind. Pinterest boards, Instagram posts, invitations, color palettes, florals, and mood-board links are all helpful.
                    </p>
                  </div>
                  <Link2 className="h-6 w-6 text-charcoal/45" />
                </div>

                <ColorPaletteSelector
                  idPrefix="overall"
                  maxLength={MAX_COLOR_PALETTE_LENGTH}
                  value={values.colorPalette}
                  onChange={(nextValue) => setFieldValue("colorPalette", nextValue)}
                  fieldRef={registerFieldRef("colorPalette")}
                  error={errors.colorPalette}
                />

                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="space-y-6">
                    <div>
                      <Label htmlFor="inspiration-links" className="mb-0">
                        Inspiration links (optional)
                      </Label>
                      <p
                        id="inspiration-links-help"
                        className="mt-2 text-sm leading-7 text-charcoal/60"
                      >
                        Paste links to any cakes, cookies, colors, themes, or designs that inspire
                        you. Pinterest, Instagram, Google Drive, Dropbox, bakery sites, and other
                        publicly accessible links are welcome. Please separate multiple links with
                        a new line. Add up to {MAX_INSPIRATION_LINKS} links; a website address without https:// is okay.
                        Make sure shared boards and files can be opened without signing in.
                      </p>
                      {featureFlags.linkFallbackEnabled ? (
                        <Textarea
                          id="inspiration-links"
                          ref={registerFieldRef("inspirationLinks")}
                          value={values.inspirationLinks.join("\n")}
                          maxLength={MAX_INSPIRATION_LINKS_TEXT_LENGTH}
                          onChange={(event) =>
                            setInspirationLinksText(event.target.value)
                          }
                          onBlur={() => validateStepOnBlur(3)}
                          placeholder="https://www.pinterest.com/..."
                          className={cn(
                            "mt-3 min-h-[150px]",
                            getFieldErrorClass(errors.inspirationLinks),
                          )}
                          aria-describedby={getDescribedBy(
                            "inspiration-links-help",
                            "inspiration-links-count",
                            errors.inspirationLinks &&
                              getErrorDescriptionId("inspirationLinks"),
                          )}
                          aria-invalid={Boolean(errors.inspirationLinks)}
                        />
                      ) : (
                        <p className="mt-3 text-sm leading-7 text-charcoal/60">
                          Inspiration links are temporarily unavailable. Share written notes
                          instead.
                        </p>
                      )}
                      {featureFlags.linkFallbackEnabled ? (
                        <p id="inspiration-links-count" className="mt-2 text-xs leading-6 text-charcoal/65">
                          {normalizeInspirationLinks(values.inspirationLinks).length} of {MAX_INSPIRATION_LINKS} links added.
                        </p>
                      ) : null}
                      <InlineError
                        id={getErrorDescriptionId("inspirationLinks")}
                        message={errors.inspirationLinks}
                      />
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="inspiration-text">Style notes</Label>
                    <p id="inspiration-text-help" className="mt-1 mb-3 text-sm leading-7 text-charcoal/60">
                      Tell us about colors, themes, florals, textures, favorite designs, or anything you want us to know.
                    </p>
                    <Textarea
                      id="inspiration-text"
                      ref={registerFieldRef("inspirationText")}
                      value={values.inspirationText ?? ""}
                      maxLength={MAX_INSPIRATION_NOTES_LENGTH}
                      onChange={(event) =>
                        setFieldValue("inspirationText", event.target.value)
                      }
                      placeholder="Share the mood, must-have details, floral direction, venue feel, or anything the links do not explain well."
                      className={cn(
                        "min-h-[180px]",
                        getFieldErrorClass(errors.inspirationText),
                      )}
                      aria-describedby={getDescribedBy("inspiration-text-help", "inspiration-text-count", errors.inspirationText && getErrorDescriptionId("inspirationText"))}
                      aria-invalid={Boolean(errors.inspirationText)}
                    />
                    <p id="inspiration-text-count" className="mt-2 text-xs leading-6 text-charcoal/65">
                      {values.inspirationText?.length ?? 0} of {MAX_INSPIRATION_NOTES_LENGTH} characters.
                    </p>
                    <InlineError
                      id={getErrorDescriptionId("inspirationText")}
                      message={errors.inspirationText}
                    />
                  </div>
                </div>

                <div className="rounded-[2rem] border border-charcoal/10 bg-cream/45 px-5 py-6 sm:px-6">
                  <p className="text-sm font-semibold uppercase tracking-[0.16em] text-charcoal/45">
                    Optional
                  </p>
                  <p className="mt-3 text-sm leading-7 text-charcoal/68">
                    No inspiration ready yet? That is completely okay — we can help shape the design from your event details.
                  </p>
                </div>
              </div>
            ) : null}

            {currentStep === 4 ? (
              <div className="space-y-6 sm:space-y-8">
                <div className="grid gap-3 rounded-[2rem] border border-charcoal/8 bg-cream/60 p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                      Review and submit
                    </p>
                    <p className="text-sm leading-7 text-charcoal/68">
                      Add the best contact details, then review the event, product, inspiration,
                      and contact sections before you submit.
                    </p>
                  </div>
                  <PhoneCall className="h-6 w-6 text-charcoal/45" />
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor="customer-name" required>
                      Your name
                    </FieldLabel>
                    <Input
                      id="customer-name"
                      ref={registerFieldRef("customerName")}
                      value={values.customerName}
                      onChange={(event) => setFieldValue("customerName", event.target.value)}
                      onBlur={() => validateStepOnBlur(4)}
                      enterKeyHint="next"
                      placeholder="Full name"
                      className={getFieldErrorClass(errors.customerName)}
                      autoComplete="name"
                      required
                      aria-required="true"
                      aria-describedby={
                        errors.customerName ? getErrorDescriptionId("customerName") : undefined
                      }
                      aria-invalid={Boolean(errors.customerName)}
                    />
                    <InlineError id={getErrorDescriptionId("customerName")} message={errors.customerName} />
                  </div>
                  <div>
                    <FieldLabel htmlFor="customer-email" required>
                      Email
                    </FieldLabel>
                    <Input
                      id="customer-email"
                      ref={registerFieldRef("customerEmail")}
                      type="email"
                      value={values.customerEmail}
                      onChange={(event) => setFieldValue("customerEmail", event.target.value)}
                      onBlur={() => validateStepOnBlur(4)}
                      enterKeyHint="next"
                      placeholder="hello@yourmail.com"
                      className={getFieldErrorClass(errors.customerEmail)}
                      autoComplete="email"
                      required
                      aria-required="true"
                      aria-describedby={
                        errors.customerEmail ? getErrorDescriptionId("customerEmail") : undefined
                      }
                      aria-invalid={Boolean(errors.customerEmail)}
                    />
                    <InlineError id={getErrorDescriptionId("customerEmail")} message={errors.customerEmail} />
                  </div>
                  <div>
                    <FieldLabel htmlFor="customer-phone" required>
                      Phone
                    </FieldLabel>
                    <Input
                      id="customer-phone"
                      ref={registerFieldRef("customerPhone")}
                      type="tel"
                      value={values.customerPhone}
                      onChange={(event) => setFieldValue("customerPhone", event.target.value)}
                      onBlur={() => validateStepOnBlur(4)}
                      enterKeyHint="next"
                      placeholder="(555) 555-5555"
                      className={getFieldErrorClass(errors.customerPhone)}
                      autoComplete="tel"
                      inputMode="tel"
                      required
                      aria-required="true"
                      aria-describedby={
                        errors.customerPhone ? getErrorDescriptionId("customerPhone") : undefined
                      }
                      aria-invalid={Boolean(errors.customerPhone)}
                    />
                    <InlineError id={getErrorDescriptionId("customerPhone")} message={errors.customerPhone} />
                  </div>
                  <div>
                    <Label htmlFor="instagram-handle">Instagram handle</Label>
                    <Input
                      id="instagram-handle"
                      ref={registerFieldRef("instagramHandle")}
                      value={values.instagramHandle ?? ""}
                      onChange={(event) =>
                        setFieldValue("instagramHandle", event.target.value)
                      }
                      placeholder="@optional"
                      className={getFieldErrorClass(errors.instagramHandle)}
                    />
                  </div>
                </div>

                <div className="grid gap-6 lg:grid-cols-[0.92fr_1.08fr]">
                  <div>
                    <FieldLabel id="preferred-contact-label" required>Preferred contact method</FieldLabel>
                    <div
                      className="grid gap-3 sm:grid-cols-3"
                      role="group"
                      aria-labelledby="preferred-contact-label"
                      aria-describedby={
                        errors.preferredContact
                          ? getErrorDescriptionId("preferredContact")
                          : undefined
                      }
                    >
                      {(["email", "text", "phone"] as const).map((option, index) => (
                        <SelectionButton
                          key={option}
                          active={values.preferredContact === option}
                          buttonRef={index === 0 ? registerFieldRef("preferredContact") : undefined}
                          className={cn(
                            errors.preferredContact && "border-rose-300 bg-rose-50/70 text-charcoal",
                          )}
                          onClick={() => setFieldValue("preferredContact", option)}
                        >
                          {option === "email"
                            ? "Email"
                            : option === "text"
                              ? "Text"
                              : "Phone"}
                        </SelectionButton>
                      ))}
                    </div>
                    <InlineError
                      id={getErrorDescriptionId("preferredContact")}
                      message={errors.preferredContact}
                    />
                  </div>
                  <div>
                    <Label htmlFor="how-heard">How did you hear about The Sweet Fork?</Label>
                    <Input
                      id="how-heard"
                      ref={registerFieldRef("howDidYouHear")}
                      value={values.howDidYouHear ?? ""}
                      onChange={(event) => setFieldValue("howDidYouHear", event.target.value)}
                      placeholder="Instagram, referral, venue, returning client..."
                      className={getFieldErrorClass(errors.howDidYouHear)}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="additional-notes">Anything else we should know?</Label>
                  <Textarea
                    id="additional-notes"
                    ref={registerFieldRef("additionalNotes")}
                    value={values.additionalNotes ?? ""}
                    maxLength={2000}
                    onChange={(event) => setFieldValue("additionalNotes", event.target.value)}
                    placeholder="Extra timing notes, venue constraints, setup details, or anything helpful before the first reply."
                    className={cn(
                      "min-h-[150px]",
                      getFieldErrorClass(errors.additionalNotes),
                    )}
                    aria-describedby={
                      errors.additionalNotes
                        ? getErrorDescriptionId("additionalNotes")
                        : undefined
                    }
                    aria-invalid={Boolean(errors.additionalNotes)}
                  />
                  <InlineError
                    id={getErrorDescriptionId("additionalNotes")}
                    message={errors.additionalNotes}
                  />
                </div>

                <div className="min-w-0 rounded-[2rem] border border-charcoal/10 bg-charcoal px-5 py-5 text-ivory sm:px-6 sm:py-6">
                  <div className="flex min-w-0 items-center gap-3">
                    <CheckCircle2 className="h-5 w-5 text-gold" />
                    <p className="text-sm font-medium">Final review before submit</p>
                  </div>
                  <div className="mt-6 grid min-w-0 gap-4">
                    <div className="min-w-0 rounded-[1.6rem] border border-white/12 bg-white/6 p-5">
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-4">
                        <p className="text-sm font-medium text-ivory">Event details</p>
                        <button
                          type="button"
                          className="rounded-full border border-white/12 px-3 py-1 text-xs uppercase tracking-[0.16em] text-ivory/78 transition hover:border-white/24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50"
                          onClick={() => goToStep(0)}
                        >
                          Edit
                        </button>
                      </div>
                      <div className="mt-4 min-w-0 space-y-3 text-sm leading-7 text-ivory/72">
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{normalizedValues.eventType}</p>
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{normalizedValues.eventDate ? formatDate(normalizedValues.eventDate) : "Date pending"}</p>
                        <p className="whitespace-pre-wrap break-words capitalize [overflow-wrap:anywhere]">
                          {normalizedValues.fulfillmentMethod}
                          {normalizedValues.deliveryZip ? ` • ZIP ${normalizedValues.deliveryZip}` : ""}
                        </p>
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          {getBudgetRangeLabel(normalizedValues.budgetRange)}
                          {" • "}
                          {getBudgetFlexibilityLabel(normalizedValues.budgetFlexibility)}
                        </p>
                      </div>
                    </div>

                    <div className="min-w-0 rounded-[1.6rem] border border-white/12 bg-white/6 p-5">
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-4">
                        <p className="text-sm font-medium text-ivory">Product selections</p>
                        <button
                          type="button"
                          className="rounded-full border border-white/12 px-3 py-1 text-xs uppercase tracking-[0.16em] text-ivory/78 transition hover:border-white/24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50"
                          onClick={() => goToStep(2)}
                        >
                          Edit
                        </button>
                      </div>
                      <div className="mt-4 min-w-0 space-y-3">
                        {selectedItems.map((item) => (
                          <div
                            key={item.productType}
                            className="min-w-0 rounded-[1.35rem] border border-white/10 bg-white/6 px-4 py-4 text-sm text-ivory/72"
                          >
                            <p className="whitespace-pre-wrap break-words font-medium text-ivory [overflow-wrap:anywhere]">
                              {catalogMap[item.productType]?.name ?? getProductDisplayLabel(item.productType)}
                            </p>
                            <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{formatSelectedItemSummary(item)}</p>
                            {item.designNotes ? (
                              <p className="mt-2 whitespace-pre-wrap break-words text-ivory/56 [overflow-wrap:anywhere]">Design: {item.designNotes}</p>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="min-w-0 rounded-[1.6rem] border border-white/12 bg-white/6 p-5">
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-4">
                        <p className="text-sm font-medium text-ivory">Design inputs</p>
                        <button
                          type="button"
                          className="rounded-full border border-white/12 px-3 py-1 text-xs uppercase tracking-[0.16em] text-ivory/78 transition hover:border-white/24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50"
                          onClick={() => goToStep(3)}
                        >
                          Edit
                        </button>
                      </div>
                      <div className="mt-4 min-w-0 space-y-3 text-sm leading-7 text-ivory/72">
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">Overall palette: {normalizedValues.colorPalette ?? "Not shared yet"}</p>
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          Inspiration links: {normalizedValues.inspirationLinks.length} link
                          {normalizedValues.inspirationLinks.length === 1 ? "" : "s"}
                        </p>
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{normalizedValues.inspirationText ?? "No additional written inspiration notes yet."}</p>
                      </div>
                    </div>

                    <div className="min-w-0 rounded-[1.6rem] border border-white/12 bg-white/6 p-5">
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-4">
                        <p className="text-sm font-medium text-ivory">Contact info</p>
                        <button
                          type="button"
                          className="rounded-full border border-white/12 px-3 py-1 text-xs uppercase tracking-[0.16em] text-ivory/78 transition hover:border-white/24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50"
                          onClick={() => goToStep(4)}
                        >
                          Edit
                        </button>
                      </div>
                      <div className="mt-4 min-w-0 space-y-3 text-sm leading-7 text-ivory/72">
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{normalizedValues.customerName}</p>
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{normalizedValues.customerEmail}</p>
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{normalizedValues.customerPhone}</p>
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          Preferred contact:{" "}
                          {normalizedValues.preferredContact === "email"
                            ? "Email"
                            : normalizedValues.preferredContact === "text"
                              ? "Text"
                              : "Phone"}
                        </p>
                        {normalizedValues.instagramHandle ? <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{normalizedValues.instagramHandle}</p> : null}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <div className="border-t border-charcoal/8 bg-cream/50 px-5 py-5 sm:px-8">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm text-charcoal/60">
                  You can go back anytime to update your answers before submitting.
                </p>
                {submitError ? (
                  <p role="alert" className="mt-2 text-sm text-rose-700">
                    {submitError}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={goToPreviousStep}
                  disabled={currentStep === 0 || isSubmitting}
                  icon={<ArrowLeft className="h-4 w-4" />}
                  className="w-full sm:w-auto"
                >
                  Back
                </Button>
                {currentStep < inquiryStepTitles.length - 1 ? (
                  <Button
                    type="button"
                    onClick={goToNextStep}
                    disabled={isSubmitting}
                    icon={<ArrowRight className="h-4 w-4" />}
                    className="w-full sm:w-auto"
                  >
                    Continue
                  </Button>
                ) : !submissionAvailable ? (
                  <a
                    href={buildEmailFallbackHref()}
                    onClick={handleEmailFallbackClick}
                    className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-charcoal px-6 py-3 text-sm font-semibold text-ivory shadow-soft transition hover:bg-charcoal/92 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50 sm:w-auto"
                  >
                    Email inquiry details
                  </a>
                ) : (
                  <Button
                    type="button"
                    onClick={submitInquiryForm}
                    disabled={isSubmitting}
                    icon={
                      isSubmitting ? (
                        <LoaderCircle className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )
                    }
                    className="w-full sm:w-auto"
                  >
                    {isSubmitting ? "Submitting inquiry..." : "Submit inquiry"}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>

        <aside className="space-y-5 xl:sticky xl:top-24">
          <div className="rounded-[2rem] border border-charcoal/10 bg-white p-5 shadow-soft sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                  What happens next
                </p>
                <h3 className="mt-3 font-serif text-[2rem] tracking-[-0.04em] text-charcoal sm:text-4xl">
                  Thoughtful review, then a tailored quote.
                </h3>
              </div>
              <Sparkles className="h-5 w-5 text-charcoal/40" />
            </div>
            <div className="mt-5 space-y-3 text-sm leading-7 text-charcoal/66">
              <p>1. The Sweet Fork reviews the event details, selected desserts, and inspiration.</p>
              <p>2. A quote and next-step details are usually sent within 24 to 48 hours.</p>
              <p>3. If everything looks right, a deposit secures the date on the calendar.</p>
            </div>
          </div>

          <div className="rounded-[2rem] border border-charcoal/10 bg-white p-5 shadow-soft sm:p-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
              Inquiry snapshot
            </p>
            <div className="mt-4 space-y-1">
              <StatRow
                label="Selected items"
                value={`${selectedItems.length} selection${selectedItems.length === 1 ? "" : "s"}`}
              />
              <StatRow
                label="Event date"
                value={
                  normalizedValues.eventDate
                    ? formatDate(normalizedValues.eventDate)
                    : "Not set yet"
                }
              />
              <StatRow
                label="Fulfillment"
                value={normalizedValues.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}
              />
              <StatRow
                label="Budget"
                value={getBudgetRangeLabel(normalizedValues.budgetRange)}
              />
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
