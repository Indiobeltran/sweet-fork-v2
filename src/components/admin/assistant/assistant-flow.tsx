"use client";

import { AlertTriangle, Check, Send, Undo2 } from "lucide-react";
import { useId, useState, useTransition } from "react";

import { ChangePreview } from "@/components/admin/assistant/change-preview";
import { appendSpoken, MicButton } from "@/components/admin/assistant/mic-button";
import { useSessionDraft } from "@/components/admin/use-session-draft";
import type { ApplyResult, AssistantInput, ProposeResult } from "@/lib/assistant/types";

type Proposal = Extract<ProposeResult, { ok: true }>;

type AssistantFlowProps = {
  approve: (input: { confirm?: boolean; id: string }) => Promise<ApplyResult>;
  discard: (input: { id: string }) => Promise<void>;
  /** sessionStorage key so typed words survive a reload; cleared once a change is approved. */
  draftKey?: string;
  examples?: string[];
  handoffMessage: string;
  label: string;
  placeholder: string;
  propose: (input: AssistantInput) => Promise<ProposeResult>;
  undo: (input: { id: string }) => Promise<ApplyResult>;
};

type Step =
  | { kind: "ask" }
  | { kind: "review"; proposal: Proposal }
  | { kind: "done"; dryRun: boolean; id: string; message: string; undone?: boolean };

/**
 * Type what changed -> see before/after -> Approve -> one-tap Undo.
 * Nothing is written until Approve; the server actions do all checking.
 */
export function AssistantFlow(props: Readonly<AssistantFlowProps>) {
  const fieldId = useId();
  const [text, setText, clearText] = useSessionDraft(props.draftKey ?? null);
  const [step, setStep] = useState<Step>({ kind: "ask" });
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const reset = () => {
    setText("");
    setConfirmed(false);
    setNotice(null);
    setError(null);
    setStep({ kind: "ask" });
  };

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

  const errorLine = error ? (
    <p role="alert" className="text-base font-medium text-[var(--brand-rose-deep)]">
      {error}
    </p>
  ) : null;

  if (step.kind === "done") {
    return (
      <div className="space-y-4">
        <p
          role="status"
          className="flex min-h-14 items-center gap-2 rounded-[16px] bg-[var(--brand-sage-soft)] px-4 text-lg font-semibold text-[var(--brand-sage)]"
        >
          <Check className="h-6 w-6 shrink-0" aria-hidden="true" />
          {step.message}
        </p>
        {errorLine}
        <div className="grid gap-3 sm:grid-cols-2">
          {!step.dryRun && !step.undone ? (
            <button
              type="button"
              className="btn-soft min-h-14 justify-center gap-2 text-base"
              disabled={isPending}
              onClick={() =>
                run(async () => {
                  const result = await props.undo({ id: step.id });
                  if (!result.ok) {
                    setError(result.message);
                    return;
                  }
                  setStep({ ...step, message: result.message, undone: true });
                })
              }
            >
              <Undo2 className="h-5 w-5" aria-hidden="true" />
              Undo
            </button>
          ) : null}
          <button type="button" className="btn-island min-h-14 justify-center text-base" onClick={reset}>
            Change something else
          </button>
        </div>
      </div>
    );
  }

  if (step.kind === "review") {
    const { proposal } = step;

    if (proposal.kind === "handoff") {
      return (
        <div className="space-y-4">
          <p role="status" className="flex min-h-14 items-center gap-2 rounded-[16px] bg-[var(--brand-gold-soft)] px-4 text-lg font-semibold text-[var(--ink-primary)]">
            <Send className="h-5 w-5 shrink-0" aria-hidden="true" />
            {props.handoffMessage}
          </p>
          <p className="text-base text-[var(--ink-secondary)]">{proposal.summary}</p>
          <button type="button" className="btn-island min-h-14 w-full justify-center text-base" onClick={reset}>
            Done
          </button>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <h2 className="studio-h2">Look right?</h2>
        <p className="text-base text-[var(--ink-secondary)]">{proposal.summary}</p>
        <ChangePreview changes={proposal.changes} />
        {proposal.confirmMessage ? (
          <label className="flex min-h-14 cursor-pointer items-start gap-3 rounded-[16px] border border-[var(--brand-gold)] bg-[var(--brand-gold-soft)] p-4 text-base text-[var(--ink-primary)]">
            <input
              type="checkbox"
              className="mt-1 h-6 w-6 shrink-0"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>
              <AlertTriangle className="mr-1 inline h-4 w-4 align-[-2px]" aria-hidden="true" />
              {proposal.confirmMessage} Tick to confirm.
            </span>
          </label>
        ) : null}
        {errorLine}
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            className="btn-island min-h-14 justify-center gap-2 text-base"
            disabled={isPending || (Boolean(proposal.confirmMessage) && !confirmed)}
            onClick={() =>
              run(async () => {
                const result = await props.approve({ confirm: confirmed, id: proposal.id });
                if (!result.ok) {
                  setError(result.message);
                  return;
                }
                clearText();
                setStep({ dryRun: result.dryRun, id: proposal.id, kind: "done", message: result.message });
              })
            }
          >
            <Check className="h-5 w-5" aria-hidden="true" />
            {isPending ? "Saving…" : "Approve"}
          </button>
          <button
            type="button"
            className="btn-soft min-h-14 justify-center text-base"
            disabled={isPending}
            onClick={() => {
              void props.discard({ id: proposal.id });
              setStep({ kind: "ask" });
              setConfirmed(false);
            }}
          >
            Not this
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
        run(async () => {
          const result = await props.propose({ text });
          if (!result.ok) {
            setError(result.message);
            return;
          }
          if (result.kind === "question") {
            setNotice(result.reply || result.summary || "Can you say a bit more?");
            return;
          }
          setNotice(null);
          setStep({ kind: "review", proposal: result });
        });
      }}
    >
      <label htmlFor={fieldId} className="text-base font-semibold text-[var(--ink-primary)]">
        {props.label}
      </label>
      <textarea
        id={fieldId}
        className="field-input min-h-32 w-full text-base"
        maxLength={1000}
        placeholder={props.placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <MicButton onText={(heard) => setText(appendSpoken(text, heard).slice(0, 1000))} />
      {props.examples?.length && !text ? (
        <div className="flex flex-wrap gap-2">
          {props.examples.map((example) => (
            <button
              key={example}
              type="button"
              className="min-h-11 rounded-full border border-[var(--hairline)] px-4 text-sm text-[var(--ink-secondary)]"
              onClick={() => setText(example)}
            >
              {example}
            </button>
          ))}
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-[14px] bg-[var(--bg-inset)] p-4 text-base text-[var(--ink-primary)]">
          {notice}
        </p>
      ) : null}
      {errorLine}
      <button
        type="submit"
        className="btn-island min-h-14 w-full justify-center text-base"
        disabled={isPending || text.trim().length < 3}
      >
        {isPending ? "Working on it… about 10 seconds" : "Show me the change"}
      </button>
      <p className="text-sm text-[var(--ink-muted)]">Nothing changes until you tap Approve.</p>
    </form>
  );
}
