"use client";

import { Check, Send, Sparkles } from "lucide-react";
import { useId, useState, useTransition } from "react";

import { appendSpoken, MicButton } from "@/components/admin/assistant/mic-button";
import { useSessionDraft } from "@/components/admin/use-session-draft";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  MAX_RAW_INPUT,
  MAX_SUMMARY,
  MAX_TITLE,
  type FeedbackDraft,
} from "@/lib/feedback/core";

import type { ShapeFeedbackResult, SubmitFeedbackResult } from "@/app/admin/(protected)/feedback/actions";

type FeedbackFlowProps = {
  shape: (input: {
    answers?: string;
    draft?: { shapedSummary: string; title: string } | null;
    raw: string;
    sourcePath?: string | null;
  }) => Promise<ShapeFeedbackResult>;
  sourcePath: string | null;
  submit: (input: {
    category?: FeedbackDraft["category"];
    followups?: string[];
    raw: string;
    shapedSummary?: string | null;
    sourcePath?: string | null;
    title?: string | null;
  }) => Promise<SubmitFeedbackResult>;
};

type Step = "dump" | "draft" | "sent";

/**
 * Brain dump (voice or typing) -> optional "Help me shape this" -> edit -> Send.
 * "Send as-is" works at every step, so the helper never blocks her.
 */
export function FeedbackFlow({ shape, sourcePath, submit }: Readonly<FeedbackFlowProps>) {
  const rawId = useId();
  const titleId = useId();
  const summaryId = useId();
  const [step, setStep] = useState<Step>("dump");
  const [raw, setRaw, clearRaw] = useSessionDraft("feedback");
  const [draft, setDraft] = useState<FeedbackDraft | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const tooShort = raw.trim().length < 3;

  const run = (work: () => Promise<void>) => {
    setError(null);
    startTransition(async () => {
      try {
        await work();
      } catch {
        setError("That didn't go through. Try again in a minute.");
      }
    });
  };

  const askHelper = (withAnswers: boolean) =>
    run(async () => {
      const answered = withAnswers
        ? (draft?.followups ?? [])
            .map((question, index) => (answers[index]?.trim() ? `${question} ${answers[index].trim()}` : ""))
            .filter(Boolean)
            .join("\n")
        : "";
      const result = await shape({
        answers: answered || undefined,
        draft: withAnswers && draft ? { shapedSummary: draft.shapedSummary, title: draft.title } : null,
        raw,
        sourcePath,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDraft(result.draft);
      setAnswers([]);
      setStep("draft");
    });

  const send = (asIs: boolean) =>
    run(async () => {
      const result = await submit(
        asIs || !draft
          ? { raw, sourcePath }
          : {
              category: draft.category,
              followups: draft.followups,
              raw,
              shapedSummary: draft.shapedSummary,
              sourcePath: draft.sourcePath,
              title: draft.title,
            },
      );
      if (!result.ok) {
        setError(result.message);
        return;
      }
      clearRaw();
      setStep("sent");
    });

  const reset = () => {
    setRaw("");
    setDraft(null);
    setAnswers([]);
    setError(null);
    setStep("dump");
  };

  const errorLine = error ? (
    <p role="alert" className="text-base font-medium text-[var(--brand-rose-deep)]">
      {error}
    </p>
  ) : null;

  const fromLine = sourcePath ? (
    <p className="text-sm text-[var(--ink-muted)]">
      About: <span className="font-medium text-[var(--ink-secondary)]">{sourcePath}</span>
    </p>
  ) : null;

  if (step === "sent") {
    return (
      <div className="space-y-4">
        <p
          role="status"
          className="flex min-h-14 items-center gap-2 rounded-[16px] bg-[var(--brand-sage-soft)] px-4 text-lg font-semibold text-[var(--brand-sage)]"
        >
          <Check className="h-6 w-6 shrink-0" aria-hidden="true" />
          Sent to Brandon. Thank you!
        </p>
        <button type="button" className="btn-island min-h-14 w-full justify-center text-base" onClick={reset}>
          Send something else
        </button>
      </div>
    );
  }

  if (step === "draft" && draft) {
    return (
      <div className="space-y-4">
        <h2 className="studio-h2">Here&apos;s what I&apos;ll send</h2>
        <p className="text-sm text-[var(--ink-muted)]">Change anything you like. The questions are optional.</p>

        <fieldset className="space-y-2">
          <legend className="text-base font-semibold text-[var(--ink-primary)]">What kind?</legend>
          <div className="flex flex-wrap gap-2">
            {FEEDBACK_CATEGORIES.map((category) => (
              <label
                key={category}
                className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${
                  draft.category === category
                    ? "border-[var(--ink-primary)] bg-[var(--ink-primary)] text-[var(--bg-canvas)]"
                    : "border-[var(--hairline)] text-[var(--ink-secondary)]"
                }`}
              >
                <input
                  type="radio"
                  name="feedback-category"
                  className="sr-only"
                  checked={draft.category === category}
                  onChange={() => setDraft({ ...draft, category })}
                />
                {FEEDBACK_CATEGORY_LABELS[category]}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1">
          <label htmlFor={titleId} className="text-base font-semibold text-[var(--ink-primary)]">
            Short title
          </label>
          <input
            id={titleId}
            className="field-input min-h-12 w-full text-base"
            maxLength={MAX_TITLE}
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={summaryId} className="text-base font-semibold text-[var(--ink-primary)]">
            What&apos;s going on
          </label>
          <textarea
            id={summaryId}
            className="field-input min-h-32 w-full text-base"
            maxLength={MAX_SUMMARY}
            value={draft.shapedSummary}
            onChange={(event) => setDraft({ ...draft, shapedSummary: event.target.value })}
          />
        </div>

        {draft.followups.length > 0 ? (
          <div className="space-y-3 rounded-[16px] bg-[var(--bg-inset)] p-4">
            <p className="text-sm font-semibold text-[var(--ink-secondary)]">Optional, only if you feel like it:</p>
            {draft.followups.map((question, index) => (
              <label key={question} className="block space-y-1">
                <span className="block text-base text-[var(--ink-primary)]">{question}</span>
                <input
                  className="field-input min-h-12 w-full text-base"
                  maxLength={300}
                  value={answers[index] ?? ""}
                  onChange={(event) => {
                    const next = [...answers];
                    next[index] = event.target.value;
                    setAnswers(next);
                  }}
                />
              </label>
            ))}
            {answers.some((answer) => answer?.trim()) ? (
              <button
                type="button"
                className="btn-soft min-h-12 w-full justify-center gap-2 text-base"
                disabled={isPending}
                onClick={() => askHelper(true)}
              >
                <Sparkles className="h-5 w-5" aria-hidden="true" />
                {isPending ? "Updating…" : "Add my answers"}
              </button>
            ) : null}
          </div>
        ) : null}

        {fromLine}
        {errorLine}
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            className="btn-island min-h-14 justify-center gap-2 text-base"
            disabled={isPending || !draft.title.trim() || !draft.shapedSummary.trim()}
            onClick={() => send(false)}
          >
            <Send className="h-5 w-5" aria-hidden="true" />
            {isPending ? "Sending…" : "Send to Brandon"}
          </button>
          <button type="button" className="btn-soft min-h-14 justify-center text-base" disabled={isPending} onClick={() => setStep("dump")}>
            Back to my words
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        askHelper(false);
      }}
    >
      <label htmlFor={rawId} className="text-base font-semibold text-[var(--ink-primary)]">
        What&apos;s bugging you, or what would help?
      </label>
      <textarea
        id={rawId}
        className="field-input min-h-36 w-full text-base"
        maxLength={MAX_RAW_INPUT}
        placeholder="Just say it however it comes out. Messy is fine."
        value={raw}
        onChange={(event) => setRaw(event.target.value)}
      />
      <MicButton onText={(heard) => setRaw(appendSpoken(raw, heard).slice(0, MAX_RAW_INPUT))} />
      {fromLine}
      {errorLine}
      <button type="submit" className="btn-island min-h-14 w-full justify-center gap-2 text-base" disabled={isPending || tooShort}>
        <Sparkles className="h-5 w-5" aria-hidden="true" />
        {isPending ? "Working on it…" : "Help me shape this"}
      </button>
      <button
        type="button"
        className="btn-soft min-h-14 w-full justify-center gap-2 text-base"
        disabled={isPending || tooShort}
        onClick={() => send(true)}
      >
        <Send className="h-5 w-5" aria-hidden="true" />
        Send as-is
      </button>
    </form>
  );
}
