"use client";

import { Check, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { answerDecisionAction, undoDecisionAction } from "@/app/admin/(protected)/decisions/actions";
import { useSessionDraft } from "@/components/admin/use-session-draft";
import { cn } from "@/lib/utils";

// Kept in step with UNDO_WINDOW_MS in src/lib/decisions/core.ts (not imported: that file uses node:crypto).
const UNDO_WINDOW_MS = 8_000;

export type DecisionCardData = {
  allowNote: boolean;
  answerLabel: string | null;
  answerNote: string | null;
  canChange: boolean;
  context: string | null;
  dateLabel: string | null;
  id: string;
  isTest: boolean;
  options: Array<{ label: string; letter: string }>;
  question: string;
  recordHref: string | null;
  recordLabel: string | null;
  status: "open" | "answered" | "expired" | "canceled";
  title: string;
  urgency: string;
};

type DecisionCardProps = {
  decision: DecisionCardData;
  initialPick?: string | null;
  via: "app" | "email_link";
};

const URGENCY_STYLES: Record<string, { edge: string; label: string; chip: string }> = {
  today: {
    chip: "border-[var(--brand-rose-deep)]/40 bg-[var(--brand-rose-soft)] text-[var(--brand-rose-deep)]",
    edge: "border-l-[var(--brand-rose-deep)]",
    label: "Today",
  },
  week: {
    chip: "border-[var(--brand-gold)]/45 bg-[var(--brand-gold-soft)] text-[var(--brand-gold-deep)]",
    edge: "border-l-[var(--brand-gold)]",
    label: "This week",
  },
  tidy: {
    chip: "border-[var(--hairline)] bg-[var(--bg-inset)] text-[var(--ink-secondary)]",
    edge: "border-l-[var(--ink-muted)]/40",
    label: "Tidy up",
  },
};

type Stage =
  | { kind: "choosing" }
  | { kind: "saved"; answerText: string; undoable: boolean }
  | { kind: "answered" };

export function DecisionCard({ decision, initialPick = null, via }: Readonly<DecisionCardProps>) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>(
    decision.status === "answered" ? { kind: "answered" } : { kind: "choosing" },
  );
  const [picked, setPicked] = useState<string | null>(
    decision.status === "open" ? (initialPick?.toUpperCase() ?? null) : null,
  );
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote, clearNote] = useSessionDraft(decision.allowNote ? `decision-note:${decision.id}` : null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const urgency = URGENCY_STYLES[decision.urgency] ?? URGENCY_STYLES.week;
  const pickedOption = decision.options.find((option) => option.letter === picked) ?? null;
  const isClosed = decision.status === "expired" || decision.status === "canceled";

  useEffect(() => {
    if (stage.kind !== "saved" || !stage.undoable) {
      return;
    }

    feedbackRef.current?.focus();
    const timer = window.setTimeout(() => {
      setStage((current) => (current.kind === "saved" ? { ...current, undoable: false } : current));
      router.refresh();
    }, UNDO_WINDOW_MS);

    return () => window.clearTimeout(timer);
  }, [stage, router]);

  function save(letter: string | null, noteText: string | null) {
    setError(null);
    startTransition(async () => {
      const result = await answerDecisionAction({ id: decision.id, letter, note: noteText, via });

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setNoteOpen(false);
      clearNote();
      setStage({ answerText: result.answerText, kind: "saved", undoable: true });
    });
  }

  function undo() {
    setError(null);
    startTransition(async () => {
      const result = await undoDecisionAction(decision.id);

      if (!result.ok) {
        setError(result.message);
        setStage((current) => (current.kind === "saved" ? { ...current, undoable: false } : current));
        return;
      }

      setPicked(null);
      setNote("");
      setStage({ kind: "choosing" });
    });
  }

  return (
    <article
      className={cn(
        "pass-card !rounded-[20px] border-l-4 !p-4 sm:!p-5",
        urgency.edge,
        isClosed && "opacity-75",
      )}
      aria-labelledby={`decision-${decision.id}-title`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-full border px-2.5 py-1 text-xs font-semibold", urgency.chip)}>
          {urgency.label}
        </span>
        {decision.dateLabel ? (
          <span className="text-sm font-medium text-[var(--ink-secondary)]">{decision.dateLabel}</span>
        ) : null}
        {decision.isTest ? (
          <span className="rounded-full border border-dashed border-[var(--ink-muted)] px-2.5 py-1 text-xs font-bold tracking-[0.12em] text-[var(--ink-secondary)]">
            TEST
          </span>
        ) : null}
      </div>

      <h3 id={`decision-${decision.id}-title`} className="mt-3 text-lg font-semibold leading-snug text-[var(--ink-primary)]">
        {decision.title}
      </h3>
      <p className="mt-1 text-base leading-6 text-[var(--ink-primary)]">{decision.question}</p>
      {decision.context ? (
        <p className="mt-1.5 text-sm leading-6 text-[var(--ink-secondary)]">{decision.context}</p>
      ) : null}

      <div className="mt-4" aria-live="polite">
        {isClosed ? (
          <p className="rounded-[14px] bg-[var(--bg-inset)] px-4 py-3 text-base text-[var(--ink-secondary)]">
            This question is closed. Nothing to do.
          </p>
        ) : stage.kind === "saved" ? (
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--brand-sage-soft)] px-4 py-3">
            <p ref={feedbackRef} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold text-[var(--brand-sage)] outline-none">
              <Check className="h-5 w-5" aria-hidden="true" />
              Saved: {stage.answerText}
            </p>
            {stage.undoable ? (
              <button
                type="button"
                className="btn-soft min-h-12 px-5 text-base"
                disabled={isPending}
                onClick={undo}
              >
                Undo
              </button>
            ) : null}
          </div>
        ) : stage.kind === "answered" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--bg-inset)] px-4 py-3">
            <p className="text-base text-[var(--ink-primary)]">
              You answered: <strong>{decision.answerLabel ?? decision.answerNote}</strong>
            </p>
            {decision.canChange ? (
              <button type="button" className="btn-soft min-h-12 px-5 text-base" onClick={() => setStage({ kind: "choosing" })}>
                Change answer
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {decision.options.map((option) => {
                const isPicked = option.letter === picked;

                return (
                  <button
                    key={option.letter}
                    type="button"
                    aria-pressed={isPicked}
                    disabled={isPending}
                    onClick={() => {
                      setPicked(option.letter);
                      setNoteOpen(false);
                    }}
                    className={cn(
                      "flex min-h-12 w-full items-center gap-3 rounded-[14px] border px-4 py-3 text-left text-base font-medium transition",
                      isPicked
                        ? "border-[var(--ink-primary)] bg-[var(--ink-primary)] text-[var(--bg-card)]"
                        : "border-[var(--hairline)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:border-[var(--brand-gold)]",
                    )}
                  >
                    <span aria-hidden="true" className="w-5 shrink-0 font-semibold opacity-70">
                      {option.letter}
                    </span>
                    <span>{option.label}</span>
                    {isPicked ? <Check className="ml-auto h-5 w-5 shrink-0" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>

            {pickedOption && via === "email_link" && picked === initialPick?.toUpperCase() ? (
              <p className="text-base font-medium text-[var(--ink-primary)]">
                You picked this in the email. Tap Confirm to save it.
              </p>
            ) : null}

            {pickedOption ? (
              <button
                type="button"
                className="btn-island min-h-14 w-full justify-center text-base"
                disabled={isPending}
                onClick={() => save(pickedOption.letter, null)}
              >
                {isPending ? <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}
                Confirm
              </button>
            ) : null}

            {!decision.allowNote ? null : noteOpen ? (
              <form
                className="space-y-2.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  save(null, note.trim());
                }}
              >
                <label htmlFor={`decision-${decision.id}-note`} className="text-sm font-medium text-[var(--ink-secondary)]">
                  Tell Forky what to do
                </label>
                <textarea
                  id={`decision-${decision.id}-note`}
                  className="field-input min-h-24 w-full text-base"
                  maxLength={1000}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  autoFocus
                />
                <button
                  type="submit"
                  className="btn-island min-h-12 w-full justify-center text-base"
                  disabled={isPending || note.trim().length === 0}
                >
                  Submit
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="btn-soft min-h-12 w-full text-base"
                disabled={isPending}
                onClick={() => {
                  setPicked(null);
                  setNoteOpen(true);
                }}
              >
                Something else
              </button>
            )}
          </div>
        )}

        {error ? (
          <p role="alert" className="mt-2.5 text-base font-medium text-[var(--brand-rose-deep)]">
            {error}
          </p>
        ) : null}
      </div>

      {decision.recordHref ? (
        <Link
          href={decision.recordHref}
          className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-[var(--ink-secondary)] underline-offset-4 hover:underline"
        >
          {decision.recordLabel ?? "Open record"} →
        </Link>
      ) : null}
    </article>
  );
}
