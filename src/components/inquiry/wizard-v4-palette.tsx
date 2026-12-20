"use client";

import { useState } from "react";
import { Check } from "lucide-react";

import { Textarea } from "@/components/ui/textarea";
import {
  getDescribedBy,
  getErrorDescriptionId,
  getFieldErrorClass,
} from "@/components/inquiry/wizard-helpers";
import {
  canApplyPaletteEdit,
  colorPaletteOptions,
  getPaletteDetailsCapacity,
  getPaletteState,
  serializePaletteSelection,
  type ColorPaletteValue,
  type PaletteState,
} from "@/components/inquiry/wizard-state";
import { V4FieldLabel, V4InlineError } from "@/components/inquiry/wizard-v4-field";
import { isNearLimit } from "@/components/inquiry/wizard-v4-helpers";
import { MAX_COLOR_PALETTE_LENGTH } from "@/lib/validations/inquiry-limits";
import { cn } from "@/lib/utils";

const paletteSwatchClassByValue: Partial<Record<ColorPaletteValue, string>> = {
  neutrals: "bg-gradient-to-br from-[#F7F1E7] via-[#DECBB3] to-[#9E8770]",
  pastels: "bg-gradient-to-br from-[#F7D9DE] via-[#F7EAC8] to-[#D4E4DA]",
  "pink-red": "bg-gradient-to-br from-[#E9B8C2] to-[#A63D52]",
  "orange-yellow": "bg-gradient-to-br from-[#F4D38B] to-[#D9844E]",
  green: "bg-gradient-to-br from-[#C8D8C3] to-[#567458]",
  blue: "bg-gradient-to-br from-[#BDD1E3] to-[#3B5978]",
  purple: "bg-gradient-to-br from-[#D8C5E2] to-[#6B4B7A]",
  "black-white": "bg-gradient-to-br from-[#FAF7F2] from-50% to-[#241E19] to-50%",
  metallics: "bg-gradient-to-br from-[#F2DFB6] via-[#C6A25F] to-[#8C6E3B]",
  seasonal: "bg-gradient-to-br from-[#C97B5A] via-[#D8B47C] to-[#5B705D]",
};

export function getNextPaletteSelectionV4(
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

export type ColorPaletteSelectorV4Props = {
  idPrefix: string;
  value?: string;
  onChange: (value: string | undefined) => void;
  fieldRef?: (element: HTMLElement | null) => void;
  error?: string;
  maxLength?: number;
  label?: string;
  helperText?: string;
  detailsLabel?: string;
  detailsPlaceholder?: string;
};

export function ColorPaletteSelectorV4({
  idPrefix,
  value,
  onChange,
  fieldRef,
  error,
  maxLength = MAX_COLOR_PALETTE_LENGTH,
  label = "Color Palette",
  helperText = "Select one or more color families, then add exact shades or colors to avoid. Choose No preference if you'd like me to guide the palette.",
  detailsLabel = "Specific colors or palette details (optional)",
  detailsPlaceholder = "Specific tones, venue colors, invitation palette, or anything to avoid",
}: ColorPaletteSelectorV4Props) {
  const [limitMessage, setLimitMessage] = useState<string | undefined>();
  const state = getPaletteState(value);
  const helpId = `${idPrefix}-palette-help`;
  const countId = `${idPrefix}-palette-count`;
  const errorId = getErrorDescriptionId(`${idPrefix}-palette`);
  const detailsId = `${idPrefix}-palette-details`;
  const selectedNoPreference = state.selectedValues.includes("no-preference");
  const count = value?.length ?? 0;
  const showCount = isNearLimit(count, maxLength);
  const lengthError =
    count > maxLength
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
    if (
      !canApplyPaletteEdit({
        currentValue: value,
        nextValue,
        currentDetails: state.customDetails,
        nextDetails: customDetails,
        maxLength,
      })
    ) {
      setLimitMessage(
        `Keep the palette to ${maxLength} characters in total. Shorten the details before adding another color.`,
      );
      return;
    }

    setLimitMessage(undefined);
    onChange(nextValue);
  };

  return (
    <div className="space-y-3">
      <V4FieldLabel id={`${idPrefix}-palette-label`}>{label}</V4FieldLabel>
      <p id={helpId} className="text-sm leading-7 text-charcoal/65">
        {helperText}
      </p>
      <div
        role="group"
        aria-labelledby={`${idPrefix}-palette-label`}
        aria-describedby={getDescribedBy(helpId, showCount && countId, displayedError && errorId)}
        className={cn(
          "flex flex-wrap gap-2 sm:rounded-[1.35rem] sm:border sm:border-charcoal/8 sm:bg-cream/40 sm:p-2.5",
          displayedError && "sm:border-rose-300 sm:bg-rose-50/70",
        )}
      >
        {colorPaletteOptions.map((option, index) => {
          const selected = state.selectedValues.includes(option.value);
          const swatchClass = paletteSwatchClassByValue[option.value];

          return (
            <button
              key={option.value}
              type="button"
              ref={index === 0 ? fieldRef : undefined}
              aria-pressed={selected}
              className={cn(
                "inline-flex min-h-[44px] items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold/50",
                selected
                  ? "border-charcoal bg-charcoal text-ivory shadow-soft"
                  : "border-charcoal/12 bg-white text-charcoal hover:border-charcoal/30",
              )}
              onClick={() => {
                const nextSelection = getNextPaletteSelectionV4(state, option.value);
                updatePalette(
                  nextSelection,
                  option.value === "no-preference" ? "" : state.customDetails,
                );
              }}
            >
              {swatchClass ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 rounded-full border",
                    selected ? "border-ivory/45" : "border-charcoal/15",
                    swatchClass,
                  )}
                />
              ) : null}
              <span>{option.label}</span>
              {selected ? (
                <Check className="-mr-1 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>
      <V4InlineError id={errorId} message={displayedError} />
      <div>
        <V4FieldLabel htmlFor={detailsId}>{detailsLabel}</V4FieldLabel>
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
          placeholder={detailsPlaceholder}
          className={cn(
            "min-h-[104px] text-base leading-6 disabled:cursor-not-allowed disabled:bg-cream/60 disabled:text-charcoal/45",
            getFieldErrorClass(displayedError),
          )}
          disabled={selectedNoPreference}
          aria-describedby={getDescribedBy(helpId, showCount && countId, displayedError && errorId)}
          aria-invalid={Boolean(displayedError)}
        />
        {showCount ? (
          <p id={countId} className="mt-2 text-[13px] leading-6 text-charcoal/65">
            {count} of {maxLength} characters, including selected color names. Longer design ideas belong in the inspiration notes.
          </p>
        ) : null}
      </div>
    </div>
  );
}
