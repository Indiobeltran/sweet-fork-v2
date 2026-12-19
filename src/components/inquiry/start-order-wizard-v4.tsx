"use client";

import {
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowLeft, ArrowRight, Check, LoaderCircle, Sparkles, X } from "lucide-react";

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
  formatV4StillNeeded,
  getStepCompletedAnalyticsParamsV4,
  getV4ErrorDisplayMessage,
  getV4StillNeededLabels,
  hasMeaningfulWizardV4State,
  hasV4ErrorFieldValue,
  isErrorForStepIdV4,
  isPreviewDryRunSubmissionResponse,
  readStoredWizardDraftV2,
  serializeFlavorNotes,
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
import { DescribeIntakePanel, trackDescribeAssist } from "@/components/inquiry/describe-intake-panel";
import { isEditableFormTarget } from "@/components/inquiry/wizard-state";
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
import type { DescribeIntakeFields } from "@/lib/inquiries/describe-intake";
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
  /** Shows the "Describe your order" choice on the first step (server-checked flag). */
  describeEnabled?: boolean;
};

// Where each dessert's count lives in the v4 form.
const V4_COUNT_FIELD = {
  "custom-cake": "servings",
  "wedding-cake": "weddingServings",
  cupcakes: "cupcakeCount",
  "sugar-cookies": "cookieCount",
  macarons: "macaronCount",
  "diy-kit": "kitCount",
} as const satisfies Record<ProductType, keyof InquiryProductItem>;

function createDefaultV4InquiryItem(
  productType: ProductType,
): InquiryProductItem {
  const base = createDefaultInquiryItem(productType);
  if (productType === "diy-kit") {
    return { ...base, kitCount: 1 };
  }
  return base;
}

const DESKTOP_QUERY = "(min-width: 1024px)";

function isDesktopViewport() {
  return typeof window !== "undefined" && window.matchMedia(DESKTOP_QUERY).matches;
}

/** Height of the sticky site header, so scroll targets land below it rather than underneath it. */
function getStickyHeaderOffset() {
  if (typeof document === "undefined") {
    return 0;
  }

  const header = document.querySelector<HTMLElement>("body header");
  if (!header) {
    return 0;
  }

  const rect = header.getBoundingClientRect();
  return rect.top <= 1 ? Math.max(0, Math.round(rect.bottom)) : 0;
}

/** Scroll so `element` sits `gap` pixels below the sticky header. */
function scrollBelowStickyHeader(
  element: HTMLElement,
  gap: number,
  behavior: ScrollBehavior = "smooth",
) {
  const top =
    element.getBoundingClientRect().top +
    window.scrollY -
    getStickyHeaderOffset() -
    gap;
  window.scrollTo({ top: Math.max(top, 0), behavior });
}

const MIN_KEYBOARD_OFFSET = 80;

export function StartOrderWizardV4({
  catalog,
  catalogSource,
  featureFlags,
  submissionAvailable,
  submissionUnavailableMessage,
  galleryContexts,
  describeEnabled = false,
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
  const [intakeMode, setIntakeMode] = useState<"form" | "describe">("form");
  const [describeMessage, setDescribeMessage] = useState("");
  const [describeNote, setDescribeNote] = useState("");
  const [describeJumpPending, setDescribeJumpPending] = useState(false);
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
  // Errors are shown only for fields the customer has left (blur) or after a Continue/Send attempt.
  const [revealedErrorKeys, setRevealedErrorKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [liveErrorMessage, setLiveErrorMessage] = useState("");
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  const isSubmittingRef = useRef(false);
  const actionBarRef = useRef<HTMLDivElement | null>(null);
  const actionBarFrozenRef = useRef(false);
  const actionBarUnfreezeTimeoutRef = useRef<number | null>(null);
  const restoredStepIdRef = useRef<InquiryWizardV4StepId | null>(null);
  const startOverModalRef = useRef<HTMLDivElement | null>(null);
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
  // How the customer last interacted. The step heading shows its focus ring only after keyboard
  // use: Safari keeps focus on a just-typed field when a button is tapped, and the heading would
  // otherwise inherit that field's keyboard-style ring on every step change.
  const lastInteractionRef = useRef<"keyboard" | "pointer">("pointer");

  const latestStateRef = useRef({ values, logistics, freeTextNote });
  latestStateRef.current = { values, logistics, freeTextNote };

  const minimumEventDate = getMinimumInquiryDate();
  const currentStepIndex = getStepIndexByIdV4(currentStepId);
  const describeActive = describeEnabled && currentStepId === "select_desserts" && intakeMode === "describe";
  const currentStepTitle = describeActive ? "Tell me about your order" : inquiryStepTitlesV4[currentStepIndex];
  const currentStepDescription = describeActive
    ? "Describe it and I'll fill in the form for you to check."
    : inquiryStepDescriptionsV4[currentStepIndex];
  // Progress reflects the step on screen (recomputed after Back), so Review reads 100%.
  const progressPercentage = Math.round(
    ((currentStepIndex + 1) / INQUIRY_STEP_ORDER_V4.length) * 100,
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

  // What this step still needs before Continue (or Send) goes through, from the same validator
  // Continue uses. Shown on the action bar as calm guidance while the customer works, not as an
  // error: errors still appear only after a blur or a Continue attempt.
  const stillNeededLabels = useMemo(
    () =>
      getV4StillNeededLabels(
        validateWizardV4Step(currentStepId, values, logistics, {
          linkFallbackEnabled: featureFlags.linkFallbackEnabled,
          freeTextNote,
        }),
        values,
      ),
    [currentStepId, featureFlags.linkFallbackEnabled, freeTextNote, logistics, values],
  );

  const focusActiveStepHeading = () => {
    const isDesktop =
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches;
    const heading = isDesktop
      ? desktopStepHeadingRef.current
      : mobileStepHeadingRef.current;
    if (!heading) {
      return;
    }
    heading.dataset.focusRing = lastInteractionRef.current;
    // The landing scroll has already started. Focusing must not scroll again: Safari would honor
    // the page's scroll-padding and leave the "Request a custom quote" title under the header.
    heading.focus({ preventScroll: true });
  };

  // Track keyboard vs pointer use for the heading focus ring (see lastInteractionRef).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      lastInteractionRef.current = "keyboard";
    };
    const handlePointerDown = () => {
      lastInteractionRef.current = "pointer";
    };

    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, []);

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

      // Re-check saved answers and flag the ones that are filled in but no longer valid
      // (for example a phone saved as "555"). Empty fields stay quiet until Continue or blur.
      const restoredErrors = validateWizardV4Step(
        "review_submit",
        draft.values,
        draft.logistics,
        {
          linkFallbackEnabled: featureFlags.linkFallbackEnabled,
          freeTextNote: restoredFreeText,
        },
      );
      const invalidSavedKeys = Object.keys(restoredErrors).filter(
        (key) => key !== "orderItems" && hasV4ErrorFieldValue(draft.values, key),
      );
      if (invalidSavedKeys.length > 0) {
        setErrors(
          Object.fromEntries(
            invalidSavedKeys.map((key) => [key, restoredErrors[key]]),
          ),
        );
        setRevealedErrorKeys(new Set(invalidSavedKeys));
      }

      if (
        hasMeaningfulWizardV4State(
          draft.values,
          draft.logistics,
          restoredFreeText,
        )
      ) {
        restoredStepIdRef.current = draft.currentStepId;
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

  // Hide the "welcome back" banner once the customer moves past the step they returned to
  useEffect(() => {
    if (
      restoredStepIdRef.current !== null &&
      currentStepId !== restoredStepIdRef.current
    ) {
      restoredStepIdRef.current = null;
      setShowRestoredBanner(false);
    }
  }, [currentStepId]);

  // Scroll & focus heading on step changes. The wizard top lands just below the sticky site
  // header, so the step tracker is always fully visible.
  useEffect(() => {
    if (!hasMountedStepRef.current) {
      hasMountedStepRef.current = true;
      return;
    }

    // A failed Continue/Send that jumped here scrolls to the first invalid field instead.
    if (shouldFocusErrorRef.current) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      const target = wizardTopRef.current;
      if (target) {
        scrollBelowStickyHeader(target, 8);
      }
      focusActiveStepHeading();
    }, 60);

    return () => window.clearTimeout(timeoutId);
  }, [currentStepId]);

  // Focus the first invalid field (top of the page first) after a failed Continue/Send
  useEffect(() => {
    if (!shouldFocusErrorRef.current || Object.keys(errors).length === 0) {
      return;
    }

    shouldFocusErrorRef.current = false;
    const candidates = Object.keys(errors)
      .filter((key) => isErrorForStepIdV4(key, currentStepId))
      .map((key) => fieldRefs.current[key])
      .filter((element): element is HTMLElement => Boolean(element?.isConnected));
    const target = candidates.sort(
      (left, right) =>
        left.getBoundingClientRect().top - right.getBoundingClientRect().top,
    )[0];

    if (target) {
      // Leave room for the field's label above it.
      scrollBelowStickyHeader(target, 72);
      target.focus({ preventScroll: true });
    }
  }, [currentStepId, errors]);

  // Scroll to top of confirmation view on successful submission
  useLayoutEffect(() => {
    if (!submissionResult || !successTopRef.current) {
      return;
    }

    scrollBelowStickyHeader(successTopRef.current, 12, "auto");
  }, [submissionResult]);

  // Manage Start over modal Escape, focus, and focus trap
  useEffect(() => {
    if (!showStartOverModal) {
      return;
    }

    startOverConfirmRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowStartOverModal(false);
        startOverTriggerRef.current?.focus();
        return;
      }

      if (event.key !== "Tab" || !startOverModalRef.current) {
        return;
      }

      const focusable = Array.from(
        startOverModalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || !startOverModalRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !startOverModalRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showStartOverModal]);

  // The mobile action bar is position:fixed; publish its height so the page (and the slim
  // /start-order footer) can reserve room for it. Desktop uses an in-flow sticky bar.
  useEffect(() => {
    const root = document.documentElement;

    if (submissionResult) {
      root.style.setProperty("--v4-action-bar-height", "0px");
      root.style.removeProperty("scroll-padding-bottom");
      return () => {
        root.style.removeProperty("--v4-action-bar-height");
      };
    }

    const bar = actionBarRef.current;
    if (!bar) {
      return;
    }

    const publish = () => {
      const height = isDesktopViewport() ? 0 : Math.ceil(bar.getBoundingClientRect().height);
      root.style.setProperty("--v4-action-bar-height", `${height}px`);
      // Anything the browser scrolls into view (focus, Tab, the iOS Previous/Next keys) stops
      // above the fixed bar instead of underneath it.
      if (height > 0) {
        root.style.setProperty("scroll-padding-bottom", `${height + 16}px`);
      } else {
        root.style.removeProperty("scroll-padding-bottom");
      }
    };

    publish();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(publish) : null;
    observer?.observe(bar);
    window.addEventListener("resize", publish);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", publish);
      root.style.removeProperty("--v4-action-bar-height");
      root.style.removeProperty("scroll-padding-bottom");
    };
  }, [submissionResult]);

  // Keep the fixed mobile bar above the on-screen keyboard (visualViewport), and keep the
  // focused field visible above the bar. The bar never switches to static/inline.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }

    let frame = 0;
    const update = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        // Never move the bar while a tap on it is in progress.
        if (actionBarFrozenRef.current) {
          return;
        }

        if (isDesktopViewport()) {
          setKeyboardOffset(0);
          return;
        }

        const rawOffset = Math.round(
          window.innerHeight - viewport.height - viewport.offsetTop,
        );
        const offset = rawOffset > MIN_KEYBOARD_OFFSET ? rawOffset : 0;
        setKeyboardOffset(offset);

        if (offset === 0) {
          return;
        }

        const active = document.activeElement as HTMLElement | null;
        const bar = actionBarRef.current;
        if (!active || !bar || !isEditableFormTarget(active)) {
          return;
        }

        const visibleBottom =
          viewport.offsetTop + viewport.height - bar.getBoundingClientRect().height - 12;
        const activeBottom = active.getBoundingClientRect().bottom;
        if (activeBottom > visibleBottom) {
          window.scrollBy({ top: activeBottom - visibleBottom });
        }
      });
    };

    // Moving between fields with the keyboard already open (iOS Previous/Next) may not resize
    // the viewport, so re-check once the browser has finished its own scroll.
    let focusTimeout = 0;
    const handleFocusIn = () => {
      window.clearTimeout(focusTimeout);
      focusTimeout = window.setTimeout(update, 250);
    };

    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    document.addEventListener("focusin", handleFocusIn);
    update();

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(focusTimeout);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (actionBarUnfreezeTimeoutRef.current !== null) {
        window.clearTimeout(actionBarUnfreezeTimeoutRef.current);
      }
    };
  }, []);

  const freezeActionBar = () => {
    actionBarFrozenRef.current = true;
    if (actionBarUnfreezeTimeoutRef.current !== null) {
      window.clearTimeout(actionBarUnfreezeTimeoutRef.current);
    }
  };

  const releaseActionBar = () => {
    if (actionBarUnfreezeTimeoutRef.current !== null) {
      window.clearTimeout(actionBarUnfreezeTimeoutRef.current);
    }
    // Hold the position until the click that follows this pointer has been delivered.
    actionBarUnfreezeTimeoutRef.current = window.setTimeout(() => {
      actionBarFrozenRef.current = false;
      actionBarUnfreezeTimeoutRef.current = null;
      window.visualViewport?.dispatchEvent(new Event("resize"));
    }, 450);
  };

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
        revealErrorKeys(Object.keys(nextErrors));
        shouldFocusErrorRef.current = true;
      }

      return false;
    }

    return true;
  };

  const revealErrorKeys = (keys: string[]) => {
    if (keys.length === 0) {
      return;
    }

    setRevealedErrorKeys((current) => {
      if (keys.every((key) => current.has(key))) {
        return current;
      }
      const next = new Set(current);
      keys.forEach((key) => next.add(key));
      return next;
    });
  };

  // Validate the step quietly when a field loses focus, and reveal only that field's error.
  const validateStepOnBlur = (
    stepId: InquiryWizardV4StepId,
    event?: { currentTarget?: EventTarget | null; target?: EventTarget | null },
  ) => {
    if (stepId !== currentStepId) {
      return;
    }

    const blurred = (event?.currentTarget ?? event?.target ?? null) as HTMLElement | null;
    const fieldKey = blurred
      ? Object.keys(fieldRefs.current).find((key) => {
          const element = fieldRefs.current[key];
          return element !== null && (element === blurred || element.contains(blurred));
        })
      : undefined;

    window.setTimeout(() => {
      const snapshot = latestStateRef.current;
      const nextErrors = validateWizardV4Step(stepId, snapshot.values, snapshot.logistics, {
        linkFallbackEnabled: featureFlags.linkFallbackEnabled,
        freeTextNote: snapshot.freeTextNote,
      });

      setErrors((current) => {
        const filtered = Object.fromEntries(
          Object.entries(current).filter(([key]) => !isErrorForStepIdV4(key, stepId)),
        );
        return { ...filtered, ...nextErrors };
      });

      if (fieldKey) {
        // A field the customer has not filled yet stays quiet until Continue/Send.
        const fieldMessage = nextErrors[fieldKey];
        if (fieldMessage && hasV4ErrorFieldValue(snapshot.values, fieldKey)) {
          revealErrorKeys([fieldKey]);
          setLiveErrorMessage(
            getV4ErrorDisplayMessage(fieldKey, fieldMessage, snapshot.values),
          );
        }
      }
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
    setDescribeNote("");
    setDescribeMessage("");
    setIntakeMode("form");
    setErrors({});
    setRevealedErrorKeys(new Set());
    setLiveErrorMessage("");
    restoredStepIdRef.current = null;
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

  const applyDescribedIntake = (fields: DescribeIntakeFields, note: string) => {
    trackInquiryStarted();
    const orderItems = fields.items
      .map((item) => ({
        ...createDefaultV4InquiryItem(item.productType),
        ...(item.count ? { [V4_COUNT_FIELD[item.productType]]: item.count } : {}),
        ...(item.flavors.length ? { flavorNotes: serializeFlavorNotes([], item.flavors.join(", ")) } : {}),
      }))
      .sort(
        (left, right) =>
          catalog.findIndex((entry) => entry.productType === left.productType) -
          catalog.findIndex((entry) => entry.productType === right.productType),
      );

    setValues((current) => ({
      ...current,
      eventType: fields.eventType ?? current.eventType,
      eventDate: fields.eventDate ?? current.eventDate,
      guestCount: fields.guestCount ?? current.guestCount,
      fulfillmentMethod: fields.fulfillmentMethod ?? current.fulfillmentMethod,
      deliveryZip: fields.deliveryZip ?? current.deliveryZip,
      budgetRange: fields.budgetRange ?? current.budgetRange,
      colorPalette: fields.colorPalette ?? current.colorPalette,
      inspirationText: fields.inspirationText ?? current.inspirationText,
      orderItems: orderItems.length > 0 ? orderItems : current.orderItems,
    }));
    setLogistics((current) => ({
      ...current,
      timeWindow: fields.timeWindow ?? current.timeWindow,
      venueAddress: fields.venueAddress ?? current.venueAddress,
      allergyNotes: fields.allergyNotes ?? current.allergyNotes,
    }));
    // The customer's own words show on the Board as "In their words".
    setFreeTextNote(note);
    setDescribeMessage("");
    setIntakeMode("form");
    setDescribeJumpPending(true);
  };

  // A read that did not work: the form takes over and the note rides along to the last step.
  const switchToForm = (note: string, message: string) => {
    setFreeTextNote(note);
    setDescribeMessage(message);
    setIntakeMode("form");
  };

  // Runs after the applied answers are in state, so the jump validates them: it stops on the
  // first step that still needs something, or lands on Review.
  useEffect(() => {
    if (!describeJumpPending) {
      return;
    }
    setDescribeJumpPending(false);
    goToStepById("review_submit");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- goToStepById is rebuilt every render; this must run once per apply.
  }, [describeJumpPending]);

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
    setLiveErrorMessage("");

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
      revealErrorKeys(Object.keys(fullErrors));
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

    // Lock synchronously on the first tap so a second tap (or a re-render mid-tap) can never
    // start another request.
    isSubmittingRef.current = true;
    setIsSubmitting(true);

    if (!validateFullInquiryForSubmit()) {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      return;
    }

    if (!submissionAvailable) {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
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

  // Only errors the customer has "earned" (blur, a Continue/Send attempt, or a restored draft)
  // are shown, using friendly v4 copy. Raw validator messages stay in `errors` for analytics.
  const visibleErrors: ErrorMap = Object.fromEntries(
    Object.entries(errors)
      .filter(([key]) => revealedErrorKeys.has(key))
      .map(([key, message]) => [key, getV4ErrorDisplayMessage(key, message, values)]),
  );

  // Confirmation Screen
  if (submissionResult) {
    const confirmedValues = builtPreview.values;
    const isPreviewDryRun = isPreviewDryRunSubmissionResponse(submissionResult);
    const confirmedSelectionCount = confirmedValues.orderItems.length;
    return (
      <section ref={successTopRef} className="section-shell pb-2 pt-4 sm:pt-6 lg:pb-12">
        <div className="grain-surface overflow-hidden rounded-[2rem] border border-charcoal/10 bg-white p-6 shadow-soft sm:rounded-[2.4rem] sm:p-10 lg:p-12">
          <div className="max-w-3xl space-y-6">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge>Inquiry received</Badge>
              {isPreviewDryRun ? (
                <span className="inline-flex items-center rounded-full border border-amber-300/80 bg-amber-50 px-3 py-1 text-[13px] font-semibold uppercase tracking-[0.12em] text-amber-900">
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
                . I&apos;ll review your {confirmedSelectionCount}{" "}
                dessert {confirmedSelectionCount === 1 ? "selection" : "selections"}{" "}
                for {confirmedValues.fulfillmentMethod === "delivery" ? "delivery" : "pickup"},
                along with your event timing and style details, and reply within
                24 to 48 hours with a tailored quote.
              </p>
              <p className="rounded-[1.25rem] border border-charcoal/10 bg-cream/60 px-4 py-3 text-sm leading-6 text-charcoal/80">
                Inspiration photos? Hold onto them. You can send them after I reply.
              </p>
            </div>

            <div className="grid gap-3.5 md:grid-cols-3">
              <div className="rounded-[1.5rem] border border-charcoal/8 bg-cream/70 p-4 sm:p-5">
                <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-charcoal/60">
                  Event date
                </p>
                <p className="mt-2 text-lg font-medium text-charcoal">
                  {confirmedValues.eventDate
                    ? formatDate(confirmedValues.eventDate)
                    : "To be confirmed"}
                </p>
              </div>
              <div className="rounded-[1.5rem] border border-charcoal/8 bg-cream/70 p-4 sm:p-5">
                <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-charcoal/60">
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
                <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-charcoal/60">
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
              <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-gold/85">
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

  const isReviewStep = currentStepId === "review_submit";
  const headingFocusClass =
    "rounded-md focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold/70 data-[focus-ring=pointer]:focus-visible:outline-none";

  return (
    <section
      ref={wizardTopRef}
      className="mx-auto max-w-7xl px-3 pb-4 sm:px-8 lg:pb-12"
    >
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {liveErrorMessage}
      </p>

      <div
        className={cn(
          "grid gap-8 lg:items-start",
          isReviewStep
            ? "lg:grid-cols-[minmax(0,760px)]"
            : "lg:grid-cols-[minmax(0,760px)_minmax(0,1fr)]",
        )}
      >
        <div className="min-w-0">
          <div className="grain-surface overflow-hidden rounded-b-[1.5rem] border-x border-b border-charcoal/10 bg-white shadow-soft sm:rounded-[2.4rem] sm:border">
            {/* Compact Wizard Header */}
            <div className="border-b border-charcoal/8 bg-cream/65 px-3.5 pb-2 pt-1.5 sm:px-8 sm:py-6">
              <p className="sr-only" aria-live="polite">
                {describeActive ? null : (
                  <>
                    Step {currentStepIndex + 1} of {INQUIRY_STEP_ORDER_V4.length}:{" "}
                  </>
                )}
                {currentStepTitle}. {currentStepDescription}
              </p>

              {/* Title row + Start over (the restore banner carries its own Start over) */}
              <div className="flex items-center justify-between gap-2">
                <h1 className="font-serif text-[1.25rem] leading-[1.12] tracking-[-0.025em] text-charcoal sm:text-[2.2rem] sm:leading-tight">
                  Request a custom quote
                </h1>
                {isDirty && !showRestoredBanner ? (
                  <button
                    ref={startOverTriggerRef}
                    type="button"
                    onClick={() => setShowStartOverModal(true)}
                    className="-my-2.5 inline-flex min-h-[44px] shrink-0 items-center rounded-full px-2.5 text-[13px] font-medium text-charcoal/72 underline underline-offset-4 transition hover:text-charcoal focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60 sm:my-0 sm:text-sm"
                  >
                    Start over
                  </button>
                ) : null}
              </div>

              <p className="mt-0.5 text-[13px] leading-[1.3] text-charcoal/70 sm:mt-1.5 sm:text-sm sm:leading-6">
                About 3 minutes. I reply within 24 to 48 hours with a tailored
                quote.
              </p>

              {/* Mobile 5-segment tracker (display only; use Back or Edit to revisit a step).
                  Hidden on the describe screen: it is one box, not step 1 of 5. */}
              <div className={cn("mt-2 lg:hidden", describeActive && "hidden")}>
                <div className="flex items-center justify-between gap-2">
                  <h2
                    ref={mobileStepHeadingRef}
                    tabIndex={-1}
                    className={cn(
                      "text-[13px] font-semibold leading-5 text-charcoal",
                      headingFocusClass,
                    )}
                  >
                    Step {currentStepIndex + 1} of {INQUIRY_STEP_ORDER_V4.length}{" "}
                    · {currentStepTitle}
                  </h2>
                  <span className="text-[13px] font-medium leading-5 text-charcoal/65">
                    {progressPercentage}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Inquiry progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPercentage}
                  aria-valuetext={`Step ${currentStepIndex + 1} of ${INQUIRY_STEP_ORDER_V4.length}: ${currentStepTitle}`}
                  className="mt-1.5 grid grid-cols-5 gap-1.5"
                >
                  {INQUIRY_STEP_ORDER_V4.map((stepId, index) => {
                    const isCurrent = stepId === currentStepId;
                    const isReached = index <= currentStepIndex;

                    return (
                      <span
                        key={stepId}
                        aria-hidden="true"
                        className={cn(
                          "block h-1.5 w-full rounded-full transition-colors",
                          isCurrent
                            ? "bg-charcoal"
                            : isReached
                              ? "bg-charcoal/75"
                              : "bg-charcoal/22",
                        )}
                      />
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[13px] leading-[1.3] text-charcoal/65">
                  Fields marked{" "}
                  <span className="font-medium text-rose-700" aria-label="required">
                    *
                  </span>{" "}
                  are required. Everything else is optional.
                </p>
              </div>

              {/* Desktop horizontal stepper */}
              <div className={cn("mt-5 hidden space-y-4", !describeActive && "lg:block")}>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px] font-medium text-charcoal/65">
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
                    className="h-1.5 overflow-hidden rounded-full bg-charcoal/15"
                  >
                    <div
                      className="h-full rounded-full bg-charcoal transition-[width] duration-300"
                      style={{ width: `${progressPercentage}%` }}
                    />
                  </div>
                </div>

                <ol aria-label="Inquiry steps" className="grid grid-cols-5 gap-2">
                  {INQUIRY_STEP_ORDER_V4.map((stepId, index) => {
                    const isCurrent = stepId === currentStepId;
                    const isCompleted = completedStepIds.has(stepId);
                    const canJump = isCompleted && !isCurrent;
                    const title = inquiryStepTitlesV4[index];
                    const content = (
                      <>
                        <span
                          aria-hidden="true"
                          className={cn(
                            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold",
                            isCurrent
                              ? "bg-charcoal text-ivory"
                              : isCompleted
                                ? "bg-gold text-charcoal"
                                : "border border-charcoal/30 bg-white text-charcoal/70",
                          )}
                        >
                          {isCompleted && !isCurrent ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            index + 1
                          )}
                        </span>
                        <span className="whitespace-normal text-[13px] font-medium leading-[1.25]">
                          {title}
                        </span>
                      </>
                    );

                    return (
                      <li key={stepId} className="min-w-0">
                        {canJump ? (
                          <button
                            type="button"
                            aria-label={`Edit step ${index + 1}: ${title}`}
                            onClick={() => goToStepById(stepId)}
                            className="flex h-full min-h-[48px] w-full cursor-pointer items-center gap-2 rounded-[1.15rem] border border-charcoal bg-charcoal px-2.5 py-2 text-left text-ivory transition hover:bg-charcoal/88 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
                          >
                            {content}
                          </button>
                        ) : (
                          <div
                            aria-current={isCurrent ? "step" : undefined}
                            className={cn(
                              "flex h-full min-h-[48px] w-full items-center gap-2 rounded-[1.15rem] border px-2.5 py-2",
                              isCurrent
                                ? "border-2 border-charcoal bg-white text-charcoal shadow-soft"
                                : "border-dashed border-charcoal/25 bg-white/70 text-charcoal/70",
                            )}
                          >
                            {content}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>

                <div className="flex items-baseline justify-between gap-4 pt-1">
                  <h2
                    ref={desktopStepHeadingRef}
                    tabIndex={-1}
                    className={cn(
                      "font-serif text-[1.75rem] leading-tight tracking-[-0.03em] text-charcoal",
                      headingFocusClass,
                    )}
                  >
                    {currentStepTitle}
                  </h2>
                  <p className="text-[13px] text-charcoal/65">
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
            <div className="px-3.5 pb-5 pt-2 sm:px-8 sm:py-7">
              {/* Restored-draft banner: shown once, on the step the customer returned to */}
              {showRestoredBanner ? (
                <div
                  role="status"
                  className="mb-3 flex items-center gap-1 rounded-[1.1rem] border border-gold/30 bg-cream/70 py-0.5 pl-3.5 pr-1 text-[13px] leading-5 text-charcoal sm:mb-5 sm:pl-4 sm:text-sm"
                >
                  <span className="min-w-0 flex-1">
                    Welcome back. Your progress was saved.
                  </span>
                  <button
                    ref={startOverTriggerRef}
                    type="button"
                    onClick={() => setShowStartOverModal(true)}
                    className="inline-flex min-h-[44px] shrink-0 items-center rounded-full px-2.5 font-medium text-charcoal underline underline-offset-4 hover:text-charcoal/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
                  >
                    Start over
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss. Your details stay saved."
                    onClick={() => {
                      restoredStepIdRef.current = null;
                      setShowRestoredBanner(false);
                    }}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-charcoal/70 transition hover:bg-charcoal/5 hover:text-charcoal focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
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
                  <p className="mt-1.5 text-[13px] leading-5 text-charcoal/70 sm:text-sm sm:leading-6">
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
                      className="mt-2 text-[13px] leading-5 text-charcoal/75 sm:text-sm"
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
                <div className="mb-4 rounded-[1.35rem] border border-charcoal/10 bg-cream/70 px-4 py-2.5 text-[13px] leading-5 text-charcoal/68 sm:mb-5 sm:text-sm">
                  I&apos;m refreshing a few menu details. Your quote will confirm
                  current pricing.
                </div>
              ) : null}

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

              {describeEnabled && currentStepId === "select_desserts" ? (
                <div className="mb-4 sm:mb-5">
                  <div
                    role="group"
                    aria-label="How would you like to start?"
                    className="flex rounded-full border border-charcoal/12 bg-cream/50 p-1 sm:inline-flex"
                  >
                    {(
                      [
                        ["form", "Fill out the form"],
                        ["describe", "Describe your order"],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={intakeMode === mode}
                        onClick={() => {
                          if (mode === "form" && intakeMode === "describe") {
                            trackDescribeAssist("switched_to_form");
                          }
                          setDescribeMessage("");
                          setIntakeMode(mode);
                        }}
                        className={cn(
                          "inline-flex min-h-[44px] flex-auto items-center justify-center gap-1 rounded-full px-2.5 text-[13px] font-medium transition min-[380px]:text-sm sm:px-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/60",
                          intakeMode === mode ? "bg-charcoal text-ivory shadow-soft" : "text-charcoal/75 hover:text-charcoal",
                        )}
                      >
                        {/* The sparkle hints "the smart way" without a tech label on the order screen. */}
                        {mode === "describe" ? <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-gold" /> : null}
                        {label}
                      </button>
                    ))}
                  </div>
                  {describeMessage && intakeMode === "form" ? (
                    <p role="status" className="mt-2 text-[13px] leading-5 text-charcoal/75 sm:text-sm">
                      {describeMessage}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {describeActive ? (
                <DescribeIntakePanel
                  catalog={catalog}
                  minimumEventDate={minimumEventDate}
                  note={describeNote}
                  onNoteChange={setDescribeNote}
                  onApply={applyDescribedIntake}
                  onUseForm={switchToForm}
                />
              ) : currentStepId === "select_desserts" ? (
                <SelectDessertsStepV4
                  catalog={catalog}
                  selectedProductTypes={selectedProductTypes}
                  onToggleProduct={toggleProductSelection}
                  errors={visibleErrors}
                  registerFieldRef={registerFieldRef}
                />
              ) : null}

              {currentStepId === "event_details" ? (
                <EventDetailsStepV4
                  values={values}
                  logistics={logistics}
                  catalogMap={catalogMap}
                  minimumEventDate={minimumEventDate}
                  errors={visibleErrors}
                  registerFieldRef={registerFieldRef}
                  onFieldChange={setFieldValue}
                  onFulfillmentMethodChange={handleFulfillmentMethodChange}
                  onLogisticsChange={setLogisticsField}
                  onBlurValidate={(event) => validateStepOnBlur("event_details", event)}
                />
              ) : null}

              {currentStepId === "customize_items" ? (
                <CustomizeItemsStepV4
                  values={values}
                  catalogMap={catalogMap}
                  expandedItems={expandedItems}
                  smartDefaultedItems={smartDefaultedItems}
                  errors={visibleErrors}
                  registerFieldRef={registerFieldRef}
                  onToggleExpand={(productType) =>
                    setExpandedItems((current) => ({
                      ...current,
                      [productType]: !current[productType],
                    }))
                  }
                  onUpdateItem={updateOrderItem}
                  onManualCountEdit={handleManualCountEdit}
                  onBlurValidate={(event) => validateStepOnBlur("customize_items", event)}
                  resetEpoch={resetEpoch}
                />
              ) : null}

              {currentStepId === "style_inspiration" ? (
                <StyleInspirationStepV4
                  values={values}
                  logistics={logistics}
                  featureFlags={featureFlags}
                  errors={visibleErrors}
                  registerFieldRef={registerFieldRef}
                  onFieldChange={setFieldValue}
                  onInspirationLinksTextChange={setInspirationLinksText}
                  onLogisticsChange={setLogisticsField}
                  onBlurValidate={(event) => validateStepOnBlur("style_inspiration", event)}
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
                  errors={visibleErrors}
                  registerFieldRef={registerFieldRef}
                  onFieldChange={setFieldValue}
                  onFreeTextNoteChange={handleFreeTextNoteChange}
                  onJumpToStep={goToStepById}
                  onBlurValidate={(event) => validateStepOnBlur("review_submit", event)}
                />
              ) : null}
            </div>
          </div>

          {/* Action bar. Rendered outside the overflow-hidden card so position:fixed always works.
              Phone: fixed to the bottom at all times, lifted above the keyboard via visualViewport.
              Desktop: sticky at the bottom of the form column. */}
          <div
            ref={actionBarRef}
            onPointerDownCapture={freezeActionBar}
            onPointerUpCapture={releaseActionBar}
            onPointerCancelCapture={releaseActionBar}
            style={
              keyboardOffset > 0
                ? { transform: `translate3d(0, -${keyboardOffset}px, 0)` }
                : undefined
            }
            data-v4-action-bar=""
            hidden={describeActive}
            className="fixed inset-x-0 bottom-0 z-30 border-t border-charcoal/12 bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur lg:sticky lg:bottom-4 lg:z-10 lg:mt-4 lg:rounded-[1.6rem] lg:border lg:border-charcoal/10 lg:bg-white/95 lg:px-6 lg:py-4 lg:shadow-soft"
          >
            {submitError ? (
              <p
                role="alert"
                className="mb-2.5 text-sm text-rose-700 lg:mb-3"
              >
                {submitError}
              </p>
            ) : null}
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-2 lg:flex-nowrap">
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
              ) : null}

              {/* Live "still needed" line: first row on phone, between Back and Continue on desktop.
                  One line at all times, so the bar never changes height as answers come in. */}
              <p
                id="v4-step-status"
                data-v4-step-status={stillNeededLabels.length > 0 ? "pending" : "ready"}
                className="order-first flex w-full min-w-0 items-center gap-1.5 text-[13px] leading-5 text-charcoal/75 lg:order-none lg:w-auto lg:flex-1 lg:justify-end"
              >
                {stillNeededLabels.length > 0 ? (
                  <>
                    <span aria-hidden="true" className="shrink-0 text-sm font-semibold leading-none text-rose-700">
                      *
                    </span>
                    <span aria-hidden="true" className="min-w-0 truncate">
                      <span className="font-medium text-charcoal">Still needed:</span>{" "}
                      {formatV4StillNeeded(stillNeededLabels)}
                    </span>
                    <span className="sr-only">
                      Still needed before you continue: {stillNeededLabels.join(", ")}.
                    </span>
                  </>
                ) : (
                  <>
                    <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-gold" />
                    <span className="min-w-0 truncate">
                      {currentStepId === "review_submit"
                        ? "Everything I need is here. Ready to send."
                        : currentStepId === "style_inspiration"
                          ? "Everything on this step is optional."
                          : "All required details are in."}
                    </span>
                  </>
                )}
              </p>

              {currentStepId !== "review_submit" ? (
                <Button
                  type="button"
                  onClick={goToNextStep}
                  disabled={isSubmitting}
                  aria-describedby="v4-step-status"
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
                  aria-busy={isSubmitting || undefined}
                  aria-describedby="v4-step-status"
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
                  className="min-h-[48px] flex-1 lg:min-w-[13.5rem] lg:flex-none lg:px-7"
                >
                  {isSubmitting ? "Sending..." : "Send my request"}
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Desktop sticky sidebar (hidden on Review, which already shows everything) */}
        {!isReviewStep ? (
          <WizardV4Sidebar
            values={values}
            logistics={logistics}
            catalogMap={catalogMap}
          />
        ) : null}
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
            ref={startOverModalRef}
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
              This clears everything you&apos;ve entered.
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
