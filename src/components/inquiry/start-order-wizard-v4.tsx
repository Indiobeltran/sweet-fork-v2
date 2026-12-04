"use client";

import {
  type FocusEvent,
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowLeft, ArrowRight, Check, LoaderCircle } from "lucide-react";

import {
  CustomizeItemsStepV4,
  EventDetailsStepV4,
  ReviewSubmitStepV4,
  SelectDessertsStepV4,
  StyleInspirationStepV4,
  WizardV4Sidebar,
  isV4OrderItemReady,
} from "@/components/inquiry/wizard-v4-steps";
import {
  buildWizardV4Payload,
  clearStoredWizardDraftV2,
  createEmptyWizardV4Logistics,
  createInitialWizardV4Values,
  createWizardDraftV2,
  findStepIdForErrorsV4,
  getStepCompletedAnalyticsParamsV4,
  getStepErrorMessageV4,
  hasMeaningfulWizardV4State,
  isErrorForStepIdV4,
  isPreviewDryRunSubmissionResponse,
  readStoredWizardDraftV2,
  submitWizardV4InquiryRequest,
  validateWizardV4Step,
  writeStoredWizardDraftV2,
  type WizardV4Logistics,
  type WizardV4SubmissionResult,
} from "@/components/inquiry/wizard-v4-helpers";
import {
  formatSelectedItemSummary,
  getSafeSubmissionErrorMessage,
  type ErrorMap,
} from "@/components/inquiry/wizard-helpers";
import { isEditableFormTarget } from "@/components/inquiry/wizard-state";
import { StepAlert } from "@/components/inquiry/wizard-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { trackAnalyticsEvent } from "@/lib/analytics/client";
import { siteConfig } from "@/lib/content/site-content";
import {
  INQUIRY_FORM_VERSION,
  consumeInquiryStarted,
  consumeInquiryStepCompleted,
  consumeInquiryStepViewed,
  createInquiryAnalyticsSession,
  emitGenerateLeadAfterPersistence,
  getBudgetBucket,
  getInquiryAnalyticsStepByIdV4,
  getInquiryFieldId,
  getInquiryValidationErrorCode,
  getLeadTimeBucket,
  getProductCategory,
} from "@/lib/analytics/events";
import {
  INQUIRY_STEP_ORDER_V4,
  createDefaultInquiryItem,
  getBudgetFlexibilityLabel,
  getBudgetRangeLabel,
  getStepIdByIndexV4,
  getStepIndexByIdV4,
  getV4ProductName,
  inquiryStepDescriptionsV4,
  inquiryStepTitlesV4,
  type InquiryFeatureFlags,
  type InquiryWizardV4StepId,
} from "@/lib/inquiries/config";
import {
  applyGalleryInquiryContext,
  clearGalleryInquirySelection,
  readGalleryInquirySelection,
  type GalleryInquiryContext,
} from "@/lib/inquiries/gallery-context";
import type { InquiryCatalogItem } from "@/lib/inquiries/types";
import { cn, formatDate } from "@/lib/utils";
import {
  getMinimumInquiryDate,
  type InquiryFormValues,
} from "@/lib/validations/inquiry";
import { MAX_ORDER_ITEM_COUNT } from "@/lib/validations/inquiry-limits";
import type {
  FulfillmentMethod,
  InquiryProductItem,
  ProductType,
} from "@/types/domain";

export type StartOrderWizardProps = {
  catalog: InquiryCatalogItem[];
  catalogSource: "live" | "fallback";
  featureFlags: InquiryFeatureFlags;
  submissionAvailable: boolean;
  submissionUnavailableMessage?: string;
  galleryContexts: GalleryInquiryContext[];
};

function createDefaultV4InquiryItem(
  productType: ProductType,
): InquiryProductItem {
  const base = createDefaultInquiryItem(productType);
  if (productType === "diy-kit") {
    return { ...base, kitCount: 1 };
  }
  return base;
}

export function StartOrderWizardV4({
  catalog,
  catalogSource,
  featureFlags,
  submissionAvailable,
  submissionUnavailableMessage,
  galleryContexts,
}: StartOrderWizardProps) {
  const startedAtRef = useRef<number>(0);
  const [currentStepId, setCurrentStepId] =
    useState<InquiryWizardV4StepId>("select_desserts");
  const [completedStepIds, setCompletedStepIds] = useState<
    Set<InquiryWizardV4StepId>
  >(() => new Set());
  const [values, setValues] = useState<InquiryFormValues>(
    createInitialWizardV4Values,
  );
  const [logistics, setLogistics] = useState<WizardV4Logistics>(
    createEmptyWizardV4Logistics,
  );
  const [freeTextNote, setFreeTextNote] = useState("");
  const [expandedItems, setExpandedItems] = useState<
    Partial<Record<ProductType, boolean>>
  >({});
  const [smartDefaultedItems, setSmartDefaultedItems] = useState<
    Set<ProductType>
  >(() => new Set());
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [showRestoredBanner, setShowRestoredBanner] = useState(false);
  const [showStartOverModal, setShowStartOverModal] = useState(false);
  const [resetEpoch, setResetEpoch] = useState(0);
  const [galleryContext, setGalleryContext] =
    useState<GalleryInquiryContext | null>(null);
  const [galleryContextAdded, setGalleryContextAdded] = useState(false);
  const [galleryContextMessage, setGalleryContextMessage] = useState("");
  const [errors, setErrors] = useState<ErrorMap>({});
  const [honeypotValue, setHoneypotValue] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionResult, setSubmissionResult] =
    useState<WizardV4SubmissionResult | null>(null);
  const [isMobileInputFocused, setIsMobileInputFocused] = useState(false);

  const isSubmittingRef = useRef(false);
  const mobileBlurTimeoutRef = useRef<number | null>(null);
  const analyticsSessionRef = useRef(createInquiryAnalyticsSession());
  const attemptedStepsRef = useRef<Set<InquiryWizardV4StepId>>(new Set());
  const manuallyEditedCountsRef = useRef<Set<ProductType>>(new Set());
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const shouldFocusErrorRef = useRef(false);
  const hasMountedStepRef = useRef(false);
  const wizardTopRef = useRef<HTMLElement | null>(null);
  const successTopRef = useRef<HTMLElement | null>(null);
  const mobileStepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const desktopStepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const startOverTriggerRef = useRef<HTMLButtonElement | null>(null);
  const startOverConfirmRef = useRef<HTMLButtonElement | null>(null);

  const latestStateRef = useRef({ values, logistics, freeTextNote });
  latestStateRef.current = { values, logistics, freeTextNote };

  const minimumEventDate = getMinimumInquiryDate();
  const currentStepIndex = getStepIndexByIdV4(currentStepId);
  const currentStepTitle = inquiryStepTitlesV4[currentStepIndex];
  const currentStepDescription = inquiryStepDescriptionsV4[currentStepIndex];
  const progressPercentage = Math.round(
    (completedStepIds.size / INQUIRY_STEP_ORDER_V4.length) * 100,
  );
  const isDirty = hasMeaningfulWizardV4State(values, logistics, freeTextNote);

  const catalogMap = useMemo(
    () =>
      catalog.reduce(
        (accumulator, item) => {
          accumulator[item.productType] = item;
          return accumulator;
        },
        {} as Record<ProductType, InquiryCatalogItem>,
      ),
    [catalog],
  );

  const selectedProductTypes = useMemo(
    () => new Set(values.orderItems.map((item) => item.productType)),
    [values.orderItems],
  );

  const builtPreview = useMemo(
    () =>
      buildWizardV4Payload(values, logistics, {
        linkFallbackEnabled: featureFlags.linkFallbackEnabled,
        freeTextNote,
      }),
    [featureFlags.linkFallbackEnabled, freeTextNote, logistics, values],
  );

  const focusActiveStepHeading = () => {
    const isDesktop =
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches;
    const heading = isDesktop
      ? desktopStepHeadingRef.current
      : mobileStepHeadingRef.current;
    heading?.focus();
  };

  // Capture form start timestamp once on mount
  useEffect(() => {
    if (!startedAtRef.current) {
      startedAtRef.current = Date.now();
    }
  }, []);

  // Restore draft v2 (with v1 migration & 14-day TTL) on mount without firing inquiry_started
  useEffect(() => {
    const draft = readStoredWizardDraftV2();

    if (draft) {
      const restoredFreeText = draft.freeTextNote ?? "";
      setValues(draft.values);
      setLogistics(draft.logistics);
      setFreeTextNote(restoredFreeText);
      setCurrentStepId(draft.currentStepId);

      // Protect any already-set cake servings from silent overwrite
      draft.values.orderItems.forEach((item) => {
        if (
          (item.productType === "custom-cake" && item.servings !== undefined) ||
          (item.productType === "wedding-cake" &&
            (item.weddingServings ?? item.servings) !== undefined)
        ) {
          manuallyEditedCountsRef.current.add(item.productType);
        }
      });

      const restoredIndex = getStepIndexByIdV4(draft.currentStepId);
      const nextCompleted = new Set<InquiryWizardV4StepId>();
      for (let idx = 0; idx < restoredIndex; idx += 1) {
        const candidateStepId = INQUIRY_STEP_ORDER_V4[idx];
        const stepErrors = validateWizardV4Step(
          candidateStepId,
          draft.values,
          draft.logistics,
          {
            linkFallbackEnabled: featureFlags.linkFallbackEnabled,
            freeTextNote: restoredFreeText,
          },
        );
        if (Object.keys(stepErrors).length === 0) {
          nextCompleted.add(candidateStepId);
        }
      }
      setCompletedStepIds(nextCompleted);

      if (
        hasMeaningfulWizardV4State(
          draft.values,
          draft.logistics,
          restoredFreeText,
        )
      ) {
        setShowRestoredBanner(true);
      }
    }

    setHasRestoredDraft(true);
  }, [featureFlags.linkFallbackEnabled]);

  // Read any pending gallery selection cleanly
  useEffect(() => {
    setGalleryContext(readGalleryInquirySelection(galleryContexts));
  }, [galleryContexts]);

  // Persist draft v2 to localStorage after hydration
  useEffect(() => {
    if (!hasRestoredDraft || submissionResult) {
      return;
    }

    if (!hasMeaningfulWizardV4State(values, logistics, freeTextNote)) {
      clearStoredWizardDraftV2();
      return;
    }

    writeStoredWizardDraftV2(
      createWizardDraftV2({
        currentStepId,
        activeItemType: values.orderItems[0]?.productType ?? null,
        values,
        logistics,
        freeTextNote,
      }),
    );
  }, [
    currentStepId,
    freeTextNote,
    hasRestoredDraft,
    logistics,
    submissionResult,
    values,
  ]);

  // Track inquiry_step_viewed once per step_id after draft restore
  useEffect(() => {
    if (!hasRestoredDraft) {
      return;
    }

    const step = getInquiryAnalyticsStepByIdV4(currentStepId);
    consumeInquiryStepViewed(analyticsSessionRef.current, step.id, () =>
      trackAnalyticsEvent("inquiry_step_viewed", {
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        step_id: step.id,
        step_name: step.name,
        step_number: step.stepNumber,
      }),
    );
  }, [currentStepId, hasRestoredDraft]);

  // Silent smart-default servings from guestCount (never fires inquiry_started, never overwrites user-typed values).
  // Only when the cake is the sole dessert: with several desserts the guests are shared, so the count is left to the customer.
  useEffect(() => {
    if (currentStepId !== "customize_items") {
      return;
    }

    const guestCount = values.guestCount;
    if (
      typeof guestCount !== "number" ||
      !Number.isInteger(guestCount) ||
      guestCount < 1 ||
      guestCount > MAX_ORDER_ITEM_COUNT ||
      values.orderItems.length !== 1
    ) {
      return;
    }

    const newlyDefaulted: ProductType[] = [];
    let changed = false;

    const nextItems = values.orderItems.map((item) => {
      if (
        item.productType === "custom-cake" &&
        item.servings === undefined &&
        !manuallyEditedCountsRef.current.has("custom-cake")
      ) {
        changed = true;
        newlyDefaulted.push("custom-cake");
        return { ...item, servings: guestCount };
      }

      if (
        item.productType === "wedding-cake" &&
        item.weddingServings === undefined &&
        item.servings === undefined &&
        !manuallyEditedCountsRef.current.has("wedding-cake")
      ) {
        changed = true;
        newlyDefaulted.push("wedding-cake");
        return { ...item, weddingServings: guestCount };
      }

      return item;
    });

    if (changed) {
      setValues((current) => ({ ...current, orderItems: nextItems }));
      setSmartDefaultedItems((current) => {
        const next = new Set(current);
        newlyDefaulted.forEach((productType) => next.add(productType));
        return next;
      });
    }
  }, [currentStepId, values.guestCount, values.orderItems]);

  // Default accordion expansion when entering customize_items or changing selected products
  useEffect(() => {
    if (currentStepId !== "customize_items") {
      return;
    }

    const isDesktop =
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches;

    setExpandedItems((current) => {
      const next: Partial<Record<ProductType, boolean>> = {};

      if (isDesktop) {
        values.orderItems.forEach((item) => {
          next[item.productType] = current[item.productType] ?? true;
        });
        return next;
      }

      const anyAlreadySet = values.orderItems.some(
        (item) => current[item.productType] !== undefined,
      );
      if (anyAlreadySet) {
        values.orderItems.forEach((item) => {
          next[item.productType] = current[item.productType] ?? false;
        });
        return next;
      }

      const firstIncomplete =
        values.orderItems.find((item) => !isV4OrderItemReady(item)) ??
        values.orderItems[0];
      values.orderItems.forEach((item) => {
        next[item.productType] =
          firstIncomplete?.productType === item.productType;
      });
      return next;
    });
  }, [currentStepId, values.orderItems]);

  // Scroll & focus heading on step changes
  useEffect(() => {
    if (!hasMountedStepRef.current) {
      hasMountedStepRef.current = true;
      return;
    }

    const timeoutId = window.setTimeout(() => {
      const target = wizardTopRef.current;
      const shouldFocusHeading = !shouldFocusErrorRef.current;

      if (target) {
        const offset = window.matchMedia("(min-width: 1024px)").matches
          ? 24
          : 8;
        const top = target.getBoundingClientRect().top + window.scrollY - offset;
        window.scrollTo({ top: Math.max(top, 0), behavior: "smooth" });
      }

      if (shouldFocusHeading) {
        window.setTimeout(() => {
          focusActiveStepHeading();
        }, 140);
      }
    }, 80);

    return () => window.clearTimeout(timeoutId);
  }, [currentStepId]);

  // Focus first error field after failed advance/submit
  useEffect(() => {
    if (!shouldFocusErrorRef.current || Object.keys(errors).length === 0) {
      return;
    }

    shouldFocusErrorRef.current = false;
    const firstKey = Object.keys(errors).find((key) =>
      isErrorForStepIdV4(key, currentStepId),
    );
    const targetKey = firstKey ?? Object.keys(errors)[0];
    const target = fieldRefs.current[targetKey];

    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => {
        target.focus();
      }, 140);
    }
  }, [currentStepId, errors]);

  // Scroll to top of confirmation view on successful submission
  useLayoutEffect(() => {
    if (!submissionResult || !successTopRef.current) {
      return;
    }

    const offset = window.matchMedia("(min-width: 1024px)").matches ? 24 : 12;
    const top =
      successTopRef.current.getBoundingClientRect().top +
      window.scrollY -
      offset;
    window.scrollTo({ top: Math.max(top, 0), behavior: "auto" });
  }, [submissionResult]);

  // Manage Start over modal Escape & focus
  useEffect(() => {
    if (!showStartOverModal) {
      return;
    }

    startOverConfirmRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowStartOverModal(false);
        startOverTriggerRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showStartOverModal]);

  const registerFieldRef =
    (key: string) => (element: HTMLElement | null) => {
      fieldRefs.current[key] = element;
    };

  const trackInquiryStarted = () => {
    consumeInquiryStarted(analyticsSessionRef.current, () =>
      trackAnalyticsEvent("inquiry_started", {
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
      }),
    );
  };

  const trackStepCompleted = (
    stepId: InquiryWizardV4StepId,
    preparedValues: InquiryFormValues,
  ) => {
    const step = getInquiryAnalyticsStepByIdV4(stepId);
    consumeInquiryStepCompleted(analyticsSessionRef.current, step.id, () =>
      trackAnalyticsEvent("inquiry_step_completed", {
        ...getStepCompletedAnalyticsParamsV4(stepId, preparedValues),
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        step_id: step.id,
        step_name: step.name,
        step_number: step.stepNumber,
      }),
    );
  };

  const trackValidationErrors = (
    stepId: InquiryWizardV4StepId,
    nextErrors: ErrorMap,
  ) => {
    const step = getInquiryAnalyticsStepByIdV4(stepId);
    Object.entries(nextErrors).forEach(([key, message]) => {
      const fieldId = getInquiryFieldId(key);
      const errorCode = getInquiryValidationErrorCode(fieldId, message);
      if (errorCode === "feature_disabled") {
        return;
      }

      trackAnalyticsEvent("inquiry_validation_error", {
        error_code: errorCode,
        field_id: fieldId,
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
        step_id: step.id,
        step_name: step.name,
        step_number: step.stepNumber,
      });
    });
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

  const handleFulfillmentMethodChange = (method: FulfillmentMethod) => {
    trackInquiryStarted();
    setValues((current) => ({
      ...current,
      fulfillmentMethod: method,
      // Switching to pickup clears deliveryZip, while keeping logistics.venueAddress in draft state
      deliveryZip: method === "pickup" ? undefined : current.deliveryZip,
    }));
    setErrors((current) => {
      const next = { ...current };
      delete next.fulfillmentMethod;
      if (method === "pickup") {
        delete next.deliveryZip;
      }
      return next;
    });
  };

  const setLogisticsField = (patch: Partial<WizardV4Logistics>) => {
    trackInquiryStarted();
    setLogistics((current) => ({
      ...current,
      ...patch,
    }));
  };

  const handleFreeTextNoteChange = (nextNote: string) => {
    trackInquiryStarted();
    setFreeTextNote(nextNote);
    setErrors((current) => {
      const next = { ...current };
      delete next.additionalNotes;
      return next;
    });
  };

  const setInspirationLinksText = (value: string) => {
    setFieldValue(
      "inspirationLinks",
      value.length === 0 ? [] : value.replace(/\r\n?/g, "\n").split("\n"),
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
        : [...current.orderItems, createDefaultV4InquiryItem(productType)];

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
    const itemIndex = values.orderItems.findIndex(
      (item) => item.productType === productType,
    );

    setValues((current) => ({
      ...current,
      orderItems: current.orderItems.map((item) =>
        item.productType === productType ? { ...item, ...patch } : item,
      ),
    }));

    setErrors((current) => {
      const next = { ...current };
      if (itemIndex !== -1) {
        Object.keys(patch).forEach((field) => {
          delete next[`orderItems.${itemIndex}.${field}`];
        });
        if (productType === "wedding-cake" && "weddingServings" in patch) {
          delete next[`orderItems.${itemIndex}.servings`];
        }
      }
      return next;
    });
  };

  const handleManualCountEdit = (productType: ProductType) => {
    manuallyEditedCountsRef.current.add(productType);
    setSmartDefaultedItems((current) => {
      if (!current.has(productType)) {
        return current;
      }
      const next = new Set(current);
      next.delete(productType);
      return next;
    });
  };

  const expandFailingItems = (
    nextErrors: ErrorMap,
    orderItems: InquiryFormValues["orderItems"],
  ) => {
    const failingTypes = new Set<ProductType>();
    Object.keys(nextErrors).forEach((key) => {
      const match = /^orderItems\.(\d+)\./.exec(key);
      if (!match) {
        return;
      }
      const item = orderItems[Number(match[1])];
      if (item) {
        failingTypes.add(item.productType);
      }
    });

    if (failingTypes.size > 0) {
      setExpandedItems((current) => {
        const next = { ...current };
        failingTypes.forEach((productType) => {
          next[productType] = true;
        });
        return next;
      });
    }
  };

  const validateStepById = (
    stepId: InquiryWizardV4StepId,
    snapshot = latestStateRef.current,
    options: { focusOnError?: boolean; trackErrors?: boolean } = {},
  ) => {
    const { focusOnError = true, trackErrors = true } = options;
    const nextErrors = validateWizardV4Step(
      stepId,
      snapshot.values,
      snapshot.logistics,
      {
        linkFallbackEnabled: featureFlags.linkFallbackEnabled,
        freeTextNote: snapshot.freeTextNote,
      },
    );

    setErrors((current) => {
      const filtered = Object.fromEntries(
        Object.entries(current).filter(
          ([key]) => !isErrorForStepIdV4(key, stepId),
        ),
      );

      return {
        ...filtered,
        ...nextErrors,
      };
    });

    if (Object.keys(nextErrors).length > 0) {
      if (trackErrors) {
        trackValidationErrors(stepId, nextErrors);
      }

      if (stepId === "customize_items") {
        expandFailingItems(nextErrors, snapshot.values.orderItems);
      }

      if (focusOnError) {
        shouldFocusErrorRef.current = true;
      }

      return false;
    }

    return true;
  };

  const validateStepOnBlur = (stepId: InquiryWizardV4StepId) => {
    if (
      stepId !== currentStepId ||
      !attemptedStepsRef.current.has(stepId)
    ) {
      return;
    }

    window.setTimeout(() => {
      validateStepById(stepId, latestStateRef.current, {
        focusOnError: false,
        trackErrors: false,
      });
    }, 0);
  };

  const goToNextStep = () => {
    attemptedStepsRef.current.add(currentStepId);

    if (!validateStepById(currentStepId)) {
      return;
    }

    const prepared = buildWizardV4Payload(values, logistics, {
      linkFallbackEnabled: featureFlags.linkFallbackEnabled,
      freeTextNote,
    }).values;

    setCompletedStepIds((current) => {
      const next = new Set(current);
      next.add(currentStepId);
      return next;
    });
    trackStepCompleted(currentStepId, prepared);

    const nextStepId = getStepIdByIndexV4(currentStepIndex + 1);
    setCurrentStepId(nextStepId);
  };

  const goToPreviousStep = () => {
    if (currentStepIndex <= 0) {
      return;
    }

    const targetStepId = getStepIdByIndexV4(currentStepIndex - 1);
    trackAnalyticsEvent("inquiry_back_clicked", {
      form_version: INQUIRY_FORM_VERSION,
      from_step_id: currentStepId,
      page_path: "/start-order",
      to_step_id: targetStepId,
    });
    setCurrentStepId(targetStepId);
  };

  const goToStepById = (targetStepId: InquiryWizardV4StepId) => {
    if (targetStepId === currentStepId) {
      return;
    }

    const targetIndex = getStepIndexByIdV4(targetStepId);

    if (targetIndex < currentStepIndex) {
      trackAnalyticsEvent("inquiry_back_clicked", {
        form_version: INQUIRY_FORM_VERSION,
        from_step_id: currentStepId,
        page_path: "/start-order",
        to_step_id: targetStepId,
      });
      setCurrentStepId(targetStepId);
      return;
    }

    const prepared = buildWizardV4Payload(values, logistics, {
      linkFallbackEnabled: featureFlags.linkFallbackEnabled,
      freeTextNote,
    }).values;

    for (let idx = currentStepIndex; idx < targetIndex; idx += 1) {
      const stepToCheck = INQUIRY_STEP_ORDER_V4[idx];
      attemptedStepsRef.current.add(stepToCheck);
      if (!validateStepById(stepToCheck)) {
        setCurrentStepId(stepToCheck);
        return;
      }

      setCompletedStepIds((current) => {
        const next = new Set(current);
        next.add(stepToCheck);
        return next;
      });
      trackStepCompleted(stepToCheck, prepared);
    }

    setCurrentStepId(targetStepId);
  };

  const handleConfirmStartOver = () => {
    clearStoredWizardDraftV2();
    setValues(createInitialWizardV4Values());
    setLogistics(createEmptyWizardV4Logistics());
    setFreeTextNote("");
    setErrors({});
    setSubmitError(null);
    setCompletedStepIds(new Set());
    setSmartDefaultedItems(new Set());
    setExpandedItems({});
    manuallyEditedCountsRef.current = new Set();
    attemptedStepsRef.current = new Set();
    setShowRestoredBanner(false);
    setShowStartOverModal(false);
    setResetEpoch((current) => current + 1);
    setCurrentStepId("select_desserts");
    // IMPORTANT: Never recreate analyticsSessionRef on Start over!
    window.setTimeout(() => {
      focusActiveStepHeading();
    }, 60);
  };

  const addGalleryInspiration = () => {
    if (!galleryContext) {
      return;
    }

    const result = applyGalleryInquiryContext(
      values,
      galleryContext,
      createDefaultV4InquiryItem(galleryContext.productType),
    );
    if (result.status === "notes_full") {
      setGalleryContextMessage(
        `Your ${galleryContext.productLabel.toLowerCase()} inspiration notes are full. Shorten them in Customize Items before adding this design.`,
      );
      return;
    }

    if (result.status === "added") {
      trackInquiryStarted();
      setValues(result.values);
    }

    clearGalleryInquirySelection();
    setGalleryContextAdded(true);
    setGalleryContextMessage(
      `Included in your ${galleryContext.productLabel.toLowerCase()} details. You can adjust it in Customize Items.`,
    );
  };

  const buildEmailFallbackHref = () => {
    const preparedValues = builtPreview.values;
    const subject = encodeURIComponent(
      `The Sweet Fork inquiry for ${preparedValues.eventType || "my celebration"}`,
    );
    const selectedSummary =
      preparedValues.orderItems.length > 0
        ? preparedValues.orderItems
            .map((item) =>
              [
                `${getV4ProductName(item.productType, catalogMap[item.productType]?.name)}: ${formatSelectedItemSummary(item)}`,
                item.flavorNotes ? `  Flavors: ${item.flavorNotes}` : "",
                item.designNotes ? `  Design: ${item.designNotes}` : "",
                item.topperText ? `  Wording or topper: ${item.topperText}` : "",
                item.colorPalette ? `  Colors: ${item.colorPalette}` : "",
                item.inspirationNotes ? `  Gallery: ${item.inspirationNotes}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            )
            .join("\n")
        : "No dessert selections yet";
    const preferredContactLabel =
      preparedValues.preferredContact === "text"
        ? "Text"
        : preparedValues.preferredContact === "phone"
          ? "Phone call"
          : "Email";

    const body = encodeURIComponent(
      [
        "Hello Melissa,",
        "",
        "I started an inquiry on the website and would like to send the details by email.",
        "",
        `Event type: ${preparedValues.eventType || "Not set"}`,
        `Event date: ${preparedValues.eventDate ? formatDate(preparedValues.eventDate) : "Not set"}`,
        `Guest count: ${preparedValues.guestCount ?? "Not set"}`,
        `Fulfillment: ${preparedValues.fulfillmentMethod === "delivery" ? "Delivery" : "Pickup in Centerville"}`,
        `Delivery ZIP: ${preparedValues.deliveryZip ?? "Not needed / not set"}`,
        `Budget range: ${getBudgetRangeLabel(preparedValues.budgetRange)}`,
        `Budget flexibility: ${getBudgetFlexibilityLabel(preparedValues.budgetFlexibility)}`,
        "",
        "Desserts:",
        selectedSummary,
        "",
        `Order colors: ${preparedValues.colorPalette ?? "Not set"}`,
        `Inspiration notes: ${preparedValues.inspirationText ?? "Not set"}`,
        `Inspiration links: ${preparedValues.inspirationLinks.join(", ") || "None"}`,
        "",
        `Name: ${preparedValues.customerName || "Not set"}`,
        `Email: ${preparedValues.customerEmail || "Not set"}`,
        `Phone: ${preparedValues.customerPhone || "Not set"}`,
        `Instagram: ${preparedValues.instagramHandle ?? "Not set"}`,
        `Preferred contact: ${preferredContactLabel}`,
        `How I heard about you: ${preparedValues.howDidYouHear ?? "Not set"}`,
        "",
        `Additional notes: ${preparedValues.additionalNotes ?? "None"}`,
      ].join("\n"),
    );

    return `mailto:${siteConfig.email}?subject=${subject}&body=${body}`;
  };

  const validateFullInquiryForSubmit = () => {
    setSubmitError(null);
    setErrors({});

    for (const stepId of INQUIRY_STEP_ORDER_V4) {
      attemptedStepsRef.current.add(stepId);
      if (!validateStepById(stepId)) {
        setCurrentStepId(stepId);
        return false;
      }
    }

    const fullErrors = validateWizardV4Step("review_submit", values, logistics, {
      linkFallbackEnabled: featureFlags.linkFallbackEnabled,
      freeTextNote,
    });

    if (Object.keys(fullErrors).length > 0) {
      const targetStepId =
        findStepIdForErrorsV4(fullErrors) ?? "review_submit";
      trackValidationErrors(targetStepId, fullErrors);
      if (targetStepId === "customize_items") {
        expandFailingItems(fullErrors, values.orderItems);
      }
      shouldFocusErrorRef.current = true;
      setErrors(fullErrors);
      setCurrentStepId(targetStepId);
      return false;
    }

    return true;
  };

  const handleEmailFallbackClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (validateFullInquiryForSubmit()) {
      return;
    }

    event.preventDefault();
  };

  const submitInquiryForm = async () => {
    if (isSubmittingRef.current) {
      return;
    }

    if (!validateFullInquiryForSubmit()) {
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

    const built = buildWizardV4Payload(values, logistics, {
      linkFallbackEnabled: featureFlags.linkFallbackEnabled,
      freeTextNote,
    });

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    try {
      const payload = await submitWizardV4InquiryRequest({
        honeypotValue,
        startedAt: startedAtRef.current || Date.now(),
        values: built.values,
      });

      emitGenerateLeadAfterPersistence({
        confirmation: payload,
        emit: trackAnalyticsEvent,
        params: {
          budget_bucket: getBudgetBucket(built.values.budgetRange),
          delivery_method: built.values.fulfillmentMethod,
          has_inspiration_links: built.values.inspirationLinks.length > 0,
          lead_time_bucket: getLeadTimeBucket(built.values.eventDate),
          page_path: "/start-order",
          product_category:
            built.values.orderItems.length === 1
              ? getProductCategory(built.values.orderItems[0].productType)
              : "multiple",
          selected_product_count: built.values.orderItems.length,
        },
        session: analyticsSessionRef.current,
      });

      clearStoredWizardDraftV2();
      setSubmissionResult(payload);
    } catch (error) {
      trackAnalyticsEvent("inquiry_submission_error", {
        error_category: "submission_failed",
        form_version: INQUIRY_FORM_VERSION,
        page_path: "/start-order",
      });
      setSubmitError(getSafeSubmissionErrorMessage(error));
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    return () => {
      if (mobileBlurTimeoutRef.current !== null) {
        window.clearTimeout(mobileBlurTimeoutRef.current);
        mobileBlurTimeoutRef.current = null;
      }
    };
  }, []);

  const handleCardFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    if (mobileBlurTimeoutRef.current !== null) {
      window.clearTimeout(mobileBlurTimeoutRef.current);
      mobileBlurTimeoutRef.current = null;
    }

    if (
      typeof window !== "undefined" &&
      !window.matchMedia("(min-width: 1024px)").matches &&
      isEditableFormTarget(event.target as HTMLElement)
    ) {
      setIsMobileInputFocused(true);
    }
  };

  const handleCardBlurCapture = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as HTMLElement | null;
    if (!nextTarget || !isEditableFormTarget(nextTarget)) {
      if (mobileBlurTimeoutRef.current !== null) {
        window.clearTimeout(mobileBlurTimeoutRef.current);
      }
      // Delay re-attaching the fixed mobile action bar so any in-progress tap
      // (pointerdown -> blur -> mouseup/click) lands cleanly on chips below.
      mobileBlurTimeoutRef.current = window.setTimeout(() => {
        setIsMobileInputFocused(false);
        mobileBlurTimeoutRef.current = null;
      }, 220);
    }
  };

  const stepHasError = Object.keys(errors).some((key) =>
    isErrorForStepIdV4(key, currentStepId),
  );

  // Confirmation Screen
  if (submissionResult) {
    const confirmedValues = builtPreview.values;
    const isPreviewDryRun = isPreviewDryRunSubmissionResponse(submissionResult);
    return (
      <section ref={successTopRef} className="section-shell pb-2 pt-4 sm:pt-6 lg:pb-12">
        <div className="grain-surface overflow-hidden rounded-[2rem] border border-charcoal/10 bg-white p-6 shadow-soft sm:rounded-[2.4rem] sm:p-10 lg:p-12">
          <div className="max-w-3xl space-y-6">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge>Inquiry received</Badge>
              {isPreviewDryRun ? (
                <span className="inline-flex items-center rounded-full border border-amber-300/80 bg-amber-50 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-amber-900">
                  Preview mode
                </span>
              ) : null}
            </div>
            {isPreviewDryRun ? (
              <p
                role="status"
                className="rounded-[1.25rem] border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-sm leading-6 text-amber-950"
              >
                Preview test only. This inquiry was NOT sent to The Sweet Fork.
              </p>
            ) : null}
            <div className="space-y-3">
              <h1 className="font-serif text-3xl tracking-[-0.03em] text-charcoal sm:text-5xl">
                Your celebration details are in.
              </h1>
              <p className="max-w-2xl text-base leading-7 text-charcoal/74">
                Your request was received under{" "}
                <span className="font-semibold text-charcoal">
                  {submissionResult.referenceCode}
                </span>
                . I&apos;ll review your desserts, event timing, and style
                details and reply within 24 to 48 hours with a tailored quote.
              </p>
              <p className="rounded-[1.25rem] border border-charcoal/10 bg-cream/60 px-4 py-3 text-sm leading-6 text-charcoal/80">
                Inspiration photos? Hold onto them. You can send them after I reply.
              </p>
            </div>

            <div className="grid gap-3.5 md:grid-cols-3">
              <div className="rounded-[1.5rem] border border-charcoal/8 bg-cream/70 p-4 sm:p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                  Event date
                </p>
                <p className="mt-2 text-lg font-medium text-charcoal">
                  {confirmedValues.eventDate
                    ? formatDate(confirmedValues.eventDate)
                    : "To be confirmed"}
                </p>
              </div>
              <div className="rounded-[1.5rem] border border-charcoal/8 bg-cream/70 p-4 sm:p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                  Desserts
                </p>
                <p className="mt-2 text-lg font-medium text-charcoal">
                  {confirmedValues.orderItems.length > 0
                    ? confirmedValues.orderItems
                        .map((item) =>
                          getV4ProductName(
                            item.productType,
                            catalogMap[item.productType]?.name,
                          ),
                        )
                        .join(", ")
                    : "To be confirmed"}
                </p>
              </div>
              <div className="rounded-[1.5rem] border border-charcoal/8 bg-cream/70 p-4 sm:p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-charcoal/45">
                  Fulfillment
                </p>
                <p className="mt-2 text-lg font-medium text-charcoal">
                  {confirmedValues.fulfillmentMethod === "delivery"
                    ? "Delivery"
                    : "Pickup in Centerville"}
                </p>
              </div>
            </div>

            <div className="rounded-[1.75rem] border border-charcoal/8 bg-charcoal px-5 py-5 text-ivory sm:px-6 sm:py-6">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold/80">
                What happens next
              </p>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <div>
                  <p className="font-medium">1. Review</p>
                  <p className="mt-1 text-sm leading-6 text-ivory/72">
                    I review your selected desserts, serving counts, and event
                    details together.
                  </p>
                </div>
                <div>
                  <p className="font-medium">2. Quote</p>
                  <p className="mt-1 text-sm leading-6 text-ivory/72">
                    A tailored quote and next steps are sent within 24 to 48
                    hours.
                  </p>
                </div>
                <div>
                  <p className="font-medium">3. Reserve</p>
                  <p className="mt-1 text-sm leading-6 text-ivory/72">
                    Once you approve the quote, a 50% deposit reserves your
                    date on the calendar.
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
    <section
      ref={wizardTopRef}
      className="mx-auto max-w-7xl px-3 pb-4 sm:px-8 lg:pb-12"
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,760px)_minmax(0,1fr)] lg:items-start">
        <div
          onFocusCapture={handleCardFocusCapture}
          onBlurCapture={handleCardBlurCapture}
          className="grain-surface overflow-hidden rounded-b-[1.5rem] border-x border-b border-charcoal/10 bg-white shadow-soft sm:rounded-[2.4rem] sm:border"
        >
          {/* Compact Wizard Header */}
          <div className="border-b border-charcoal/8 bg-cream/65 px-3.5 pb-1 pt-1.5 sm:px-8 sm:py-6">
            <p className="sr-only" aria-live="polite">
              Step {currentStepIndex + 1} of {INQUIRY_STEP_ORDER_V4.length}:{" "}
              {currentStepTitle}. {currentStepDescription}
            </p>

            {/* Title row + optional Start over */}
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-serif text-[1.25rem] leading-[1.12] tracking-[-0.025em] text-charcoal sm:text-[2.2rem] sm:leading-tight">
                Request a custom quote
              </h1>
              {isDirty ? (
                <button
                  ref={startOverTriggerRef}
                  type="button"
                  onClick={() => setShowStartOverModal(true)}
                  className="-my-2.5 inline-flex min-h-[44px] shrink-0 items-center rounded-full px-2.5 text-xs font-medium text-charcoal/70 underline underline-offset-4 transition hover:text-charcoal focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60 sm:my-0 sm:text-sm"
                >
                  Start over
                </button>
              ) : null}
            </div>

            <p className="mt-0.5 text-[11px] leading-[1.25] text-charcoal/68 sm:mt-1.5 sm:text-sm sm:leading-6">
              About 3 minutes. I reply within 24 to 48 hours with a tailored
              quote.
            </p>

            {/* Mobile 5-segment labeled tracker */}
            <div className="mt-1 lg:hidden">
              <div className="flex items-center justify-between gap-2">
                <h2
                  ref={mobileStepHeadingRef}
                  tabIndex={-1}
                  className="text-xs font-semibold leading-4 text-charcoal focus:outline-none"
                >
                  Step {currentStepIndex + 1} of {INQUIRY_STEP_ORDER_V4.length}{" "}
                  · {currentStepTitle}
                </h2>
                <span className="text-[11px] font-medium leading-4 text-charcoal/60">
                  {progressPercentage}%
                </span>
              </div>
              <div
                role="list"
                aria-label="Inquiry steps"
                className="-my-3 grid grid-cols-5 gap-2"
              >
                {INQUIRY_STEP_ORDER_V4.map((stepId, index) => {
                  const isCurrent = stepId === currentStepId;
                  const isCompleted = completedStepIds.has(stepId);
                  const canJump = isCompleted && !isCurrent;
                  const title = inquiryStepTitlesV4[index];

                  return (
                    <div key={stepId} role="listitem" className="min-w-0">
                      <button
                        type="button"
                        disabled={!canJump}
                        aria-current={isCurrent ? "step" : undefined}
                        aria-label={`Step ${index + 1}: ${title}${isCompleted ? " (Completed)" : isCurrent ? " (Current step)" : ""}`}
                        onClick={() => {
                          if (canJump) {
                            goToStepById(stepId);
                          }
                        }}
                        className="flex min-h-[44px] w-full min-w-[44px] items-center justify-center rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60 disabled:cursor-default"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "block h-1.5 w-full rounded-full transition",
                            isCompleted
                              ? "bg-charcoal"
                              : isCurrent
                                ? "border-2 border-charcoal bg-white"
                                : "bg-charcoal/14",
                          )}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] leading-[1.2] text-charcoal/62">
                Fields marked{" "}
                <span className="font-medium text-rose-700" aria-label="required">
                  *
                </span>{" "}
                are required. Everything else is optional.
              </p>
            </div>

            {/* Desktop horizontal stepper */}
            <div className="mt-5 hidden space-y-4 lg:block">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs uppercase tracking-[0.16em] text-charcoal/52">
                  <span>
                    Step {currentStepIndex + 1} of {INQUIRY_STEP_ORDER_V4.length}
                  </span>
                  <span>{progressPercentage}% complete</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Inquiry progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPercentage}
                  className="h-1.5 overflow-hidden rounded-full bg-charcoal/10"
                >
                  <div
                    className="h-full rounded-full bg-charcoal transition-[width] duration-300"
                    style={{ width: `${progressPercentage}%` }}
                  />
                </div>
              </div>

              <div
                role="list"
                aria-label="Inquiry steps"
                className="grid grid-cols-5 gap-2"
              >
                {INQUIRY_STEP_ORDER_V4.map((stepId, index) => {
                  const isCurrent = stepId === currentStepId;
                  const isCompleted = completedStepIds.has(stepId);
                  const canJump = isCompleted && !isCurrent;
                  const title = inquiryStepTitlesV4[index];

                  return (
                    <div key={stepId} role="listitem" className="min-w-0">
                      <button
                        type="button"
                        disabled={!canJump}
                        aria-current={isCurrent ? "step" : undefined}
                        onClick={() => {
                          if (canJump) {
                            goToStepById(stepId);
                          }
                        }}
                        className={cn(
                          "flex h-full min-h-[48px] w-full items-center gap-2 rounded-[1.15rem] border px-2.5 py-2 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60 disabled:cursor-default",
                          isCurrent
                            ? "border-2 border-charcoal bg-white text-charcoal shadow-soft"
                            : isCompleted
                              ? "border-charcoal bg-charcoal text-ivory hover:bg-charcoal/90"
                              : "border-charcoal/10 bg-white/60 text-charcoal/52",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                            isCompleted
                              ? "bg-gold text-charcoal"
                              : isCurrent
                                ? "bg-charcoal text-ivory"
                                : "bg-charcoal/10 text-charcoal/55",
                          )}
                        >
                          {isCompleted ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            index + 1
                          )}
                        </span>
                        <span className="whitespace-normal text-xs font-medium leading-[1.25]">
                          {title}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-baseline justify-between gap-4 pt-1">
                <h2
                  ref={desktopStepHeadingRef}
                  tabIndex={-1}
                  className="font-serif text-[1.75rem] leading-tight tracking-[-0.03em] text-charcoal focus:outline-none"
                >
                  {currentStepTitle}
                </h2>
                <p className="text-xs text-charcoal/60">
                  Fields marked{" "}
                  <span
                    className="font-medium text-rose-700"
                    aria-label="required"
                  >
                    *
                  </span>{" "}
                  are required. Everything else is optional.
                </p>
              </div>
            </div>
          </div>

          {/* Step Body */}
          <div className="px-3.5 pb-4 pt-1.5 sm:px-8 sm:py-7">
            {/* Restored-draft banner */}
            {showRestoredBanner ? (
              <div
                role="status"
                className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[1.25rem] border border-gold/30 bg-cream/70 px-3.5 py-2 text-xs text-charcoal sm:mb-5 sm:px-4 sm:py-2.5 sm:text-sm"
              >
                <span>Welcome back. Your progress was saved.</span>
                <button
                  type="button"
                  onClick={() => setShowStartOverModal(true)}
                  className="inline-flex min-h-[44px] items-center rounded-full px-2.5 font-medium text-charcoal underline underline-offset-4 hover:text-charcoal/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
                >
                  Start over
                </button>
              </div>
            ) : null}

            {/* Gallery context banner (preserved from v3) */}
            {galleryContext ? (
              <div className="mb-4 rounded-[1.35rem] border border-gold/25 bg-cream/60 px-4 py-3.5 sm:mb-5 sm:px-5">
                <p className="eyebrow-label">
                  Your gallery inspiration · {galleryContext.productLabel}
                </p>
                <p className="mt-1.5 font-serif text-xl leading-tight text-charcoal sm:text-2xl">
                  {galleryContext.title}
                </p>
                <p className="mt-1.5 text-xs leading-5 text-charcoal/70 sm:text-sm sm:leading-6">
                  Add this reference to your inquiry, then tell me what
                  you&apos;d like to make your own.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    size="sm"
                    onClick={addGalleryInspiration}
                    disabled={galleryContextAdded}
                    className="min-h-[44px]"
                  >
                    {galleryContextAdded
                      ? "Added to your inquiry"
                      : "Add this inspiration"}
                  </Button>
                  <button
                    type="button"
                    className="min-h-[44px] rounded-full px-3 text-sm text-charcoal/70 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
                    onClick={() => {
                      clearGalleryInquirySelection();
                      setGalleryContext(null);
                      setGalleryContextMessage("");
                    }}
                  >
                    Dismiss
                  </button>
                </div>
                {galleryContextMessage ? (
                  <p
                    role="status"
                    className="mt-2 text-xs leading-5 text-charcoal/75 sm:text-sm"
                  >
                    {galleryContextMessage}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Paused submission or fallback catalog notices */}
            {!submissionAvailable ? (
              <div className="mb-4 rounded-[1.35rem] border border-gold/30 bg-gold/10 px-4 py-3 text-sm leading-6 text-charcoal/76 sm:mb-5">
                <p className="font-medium text-charcoal">
                  Online submission is paused.
                </p>
                <p className="mt-1">
                  {submissionUnavailableMessage ??
                    "You can still prepare your inquiry details here, then email me directly from the review step."}
                </p>
              </div>
            ) : catalogSource === "fallback" ? (
              <div className="mb-4 rounded-[1.35rem] border border-charcoal/10 bg-cream/70 px-4 py-2.5 text-xs leading-5 text-charcoal/68 sm:mb-5 sm:text-sm">
                I&apos;m refreshing a few menu details. Your quote will confirm
                current pricing.
              </div>
            ) : null}

            <StepAlert
              message={
                stepHasError
                  ? getStepErrorMessageV4(
                      currentStepId,
                      errors,
                      values.orderItems,
                    )
                  : undefined
              }
            />

            {/* Honeypot (offscreen, aria-hidden) */}
            <div className="sr-only" aria-hidden="true">
              <label htmlFor="v4-website">Leave this field empty</label>
              <input
                id="v4-website"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={honeypotValue}
                onChange={(event) => setHoneypotValue(event.target.value)}
              />
            </div>

            {currentStepId === "select_desserts" ? (
              <SelectDessertsStepV4
                catalog={catalog}
                selectedProductTypes={selectedProductTypes}
                onToggleProduct={toggleProductSelection}
                errors={errors}
                registerFieldRef={registerFieldRef}
              />
            ) : null}

            {currentStepId === "event_details" ? (
              <EventDetailsStepV4
                values={values}
                logistics={logistics}
                catalogMap={catalogMap}
                minimumEventDate={minimumEventDate}
                errors={errors}
                registerFieldRef={registerFieldRef}
                onFieldChange={setFieldValue}
                onFulfillmentMethodChange={handleFulfillmentMethodChange}
                onLogisticsChange={setLogisticsField}
                onBlurValidate={() => validateStepOnBlur("event_details")}
              />
            ) : null}

            {currentStepId === "customize_items" ? (
              <CustomizeItemsStepV4
                values={values}
                catalogMap={catalogMap}
                expandedItems={expandedItems}
                smartDefaultedItems={smartDefaultedItems}
                errors={errors}
                registerFieldRef={registerFieldRef}
                onToggleExpand={(productType) =>
                  setExpandedItems((current) => ({
                    ...current,
                    [productType]: !current[productType],
                  }))
                }
                onUpdateItem={updateOrderItem}
                onManualCountEdit={handleManualCountEdit}
                onBlurValidate={() => validateStepOnBlur("customize_items")}
                resetEpoch={resetEpoch}
              />
            ) : null}

            {currentStepId === "style_inspiration" ? (
              <StyleInspirationStepV4
                values={values}
                logistics={logistics}
                featureFlags={featureFlags}
                errors={errors}
                registerFieldRef={registerFieldRef}
                onFieldChange={setFieldValue}
                onInspirationLinksTextChange={setInspirationLinksText}
                onLogisticsChange={setLogisticsField}
                onBlurValidate={() => validateStepOnBlur("style_inspiration")}
              />
            ) : null}

            {currentStepId === "review_submit" ? (
              <ReviewSubmitStepV4
                values={values}
                logistics={logistics}
                freeTextNote={freeTextNote}
                catalogMap={catalogMap}
                featureFlags={featureFlags}
                linksPausedNoteVisible={builtPreview.linksPausedNoteVisible}
                errors={errors}
                registerFieldRef={registerFieldRef}
                onFieldChange={setFieldValue}
                onFreeTextNoteChange={handleFreeTextNoteChange}
                onJumpToStep={goToStepById}
                onBlurValidate={() => validateStepOnBlur("review_submit")}
              />
            ) : null}
          </div>

          {/* Action Bar: Sticky bottom on mobile (unsticks gracefully on mobile input focus), static on desktop */}
          <div
            className={cn(
              "border-t border-charcoal/12 bg-white/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur lg:static lg:border-t lg:border-charcoal/8 lg:bg-cream/45 lg:px-8 lg:py-5",
              isMobileInputFocused
                ? "static"
                : "fixed inset-x-0 bottom-0 z-30",
            )}
          >
            {submitError ? (
              <p
                role="alert"
                className="mb-2.5 text-sm text-rose-700 lg:mb-3"
              >
                {submitError}
              </p>
            ) : null}
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
              {currentStepId !== "select_desserts" ? (
                <button
                  type="button"
                  onClick={goToPreviousStep}
                  disabled={isSubmitting}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-charcoal/80 transition hover:bg-charcoal/5 hover:text-charcoal disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60 lg:border lg:border-charcoal/15 lg:bg-white lg:px-5"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back</span>
                </button>
              ) : (
                <span className="hidden text-xs text-charcoal/58 lg:inline">
                  You can edit any step before sending.
                </span>
              )}

              {currentStepId !== "review_submit" ? (
                <Button
                  type="button"
                  onClick={goToNextStep}
                  disabled={isSubmitting}
                  icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  className="min-h-[48px] flex-1 lg:flex-none lg:px-7"
                >
                  Continue
                </Button>
              ) : !submissionAvailable ? (
                <a
                  href={buildEmailFallbackHref()}
                  onClick={handleEmailFallbackClick}
                  className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-full bg-charcoal px-6 py-3 text-sm font-semibold text-ivory shadow-soft transition hover:bg-charcoal/92 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60 lg:flex-none"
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
                      <LoaderCircle
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                  className="min-h-[48px] flex-1 lg:flex-none lg:px-7"
                >
                  {isSubmitting ? "Sending request..." : "Send my request"}
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Desktop sticky sidebar */}
        <WizardV4Sidebar
          values={values}
          logistics={logistics}
          catalogMap={catalogMap}
        />
      </div>

      {/* Start Over Confirmation Modal */}
      {showStartOverModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 p-4 backdrop-blur-[2px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setShowStartOverModal(false);
              startOverTriggerRef.current?.focus();
            }
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="v4-start-over-title"
            aria-describedby="v4-start-over-desc"
            className="w-full max-w-md rounded-[1.75rem] border border-charcoal/12 bg-white p-6 shadow-soft"
          >
            <h2
              id="v4-start-over-title"
              className="font-serif text-2xl leading-tight text-charcoal"
            >
              Start over?
            </h2>
            <p
              id="v4-start-over-desc"
              className="mt-2 text-sm leading-6 text-charcoal/72"
            >
              Start over? This clears everything you&apos;ve entered.
            </p>
            <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowStartOverModal(false);
                  startOverTriggerRef.current?.focus();
                }}
                className="min-h-[44px] w-full sm:w-auto"
              >
                Keep editing
              </Button>
              <button
                ref={startOverConfirmRef}
                type="button"
                onClick={handleConfirmStartOver}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-charcoal px-5 text-sm font-medium text-ivory transition hover:bg-charcoal/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60 sm:w-auto"
              >
                Clear and start over
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
