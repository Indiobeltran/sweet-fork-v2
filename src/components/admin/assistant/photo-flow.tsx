"use client";

import { Check, ImagePlus, Undo2 } from "lucide-react";
import { useEffect, useId, useState, useTransition } from "react";

import { appendSpoken, MicButton } from "@/components/admin/assistant/mic-button";
import { useSessionDraft } from "@/components/admin/use-session-draft";
import type { ApplyResult } from "@/lib/assistant/types";
import type { PhotoProposeResult } from "@/app/admin/(protected)/site-assistant/photo-actions";

type Proposal = Extract<PhotoProposeResult, { kind: "photo" }>;

type PhotoFlowProps = {
  approve: (formData: FormData) => Promise<ApplyResult>;
  discard: (input: { id: string }) => Promise<void>;
  propose: (formData: FormData) => Promise<PhotoProposeResult>;
  undo: (input: { id: string }) => Promise<ApplyResult>;
};

type Step =
  | { kind: "ask" }
  | { kind: "review"; proposal: Proposal }
  | { kind: "done"; dryRun: boolean; id: string; message: string; undone?: boolean };

const MAX_EDGE = 2048;

/**
 * Shrinks a phone photo before it leaves the phone: fits the server and Claude's
 * size limits, fixes rotation, and drops hidden data such as GPS location.
 */
async function shrinkPhoto(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
  if (!blob) throw new Error("encode failed");
  return new File([blob], "photo.jpg", { type: "image/jpeg" });
}

function PhotoBox({ label, src }: Readonly<{ label: string; src: string | null }>) {
  return (
    <figure className="space-y-1">
      <figcaption className="text-sm font-semibold text-[var(--ink-muted)]">{label}</figcaption>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- local preview or storage URL, shown at small size
        <img alt="" className="aspect-[4/3] w-full rounded-[14px] object-cover" src={src} />
      ) : (
        <div className="flex aspect-[4/3] w-full items-center justify-center rounded-[14px] bg-[var(--bg-inset)] p-3 text-center text-sm text-[var(--ink-muted)]">
          Built-in photo
        </div>
      )}
    </figure>
  );
}

export function PhotoFlow(props: Readonly<PhotoFlowProps>) {
  const fileId = useId();
  const noteId = useId();
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [text, setText, clearText] = useSessionDraft("assistant:photo");
  const [step, setStep] = useState<Step>({ kind: "ask" });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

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

  const reset = () => {
    setPhoto(null);
    setPreviewUrl(null);
    setText("");
    setNotice(null);
    setError(null);
    setStep({ kind: "ask" });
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
            Add another photo
          </button>
        </div>
      </div>
    );
  }

  if (step.kind === "review") {
    const { proposal } = step;

    return (
      <div className="space-y-4">
        <h2 className="studio-h2">Look right?</h2>
        <p className="text-base text-[var(--ink-secondary)]">{proposal.summary}</p>
        <div className="grid grid-cols-2 gap-3">
          {proposal.replaces ? (
            <PhotoBox label="Now" src={proposal.beforeUrl} />
          ) : (
            <div className="flex items-center rounded-[14px] bg-[var(--bg-inset)] p-3 text-sm text-[var(--ink-secondary)]">
              Added to {proposal.where}
              {proposal.categoryName ? ` · ${proposal.categoryName}` : ""}
            </div>
          )}
          <PhotoBox label={proposal.replaces ? "After" : "New photo"} src={previewUrl} />
        </div>
        <dl className="space-y-2 rounded-[16px] bg-[var(--bg-inset)] p-4 text-base">
          <div>
            <dt className="text-sm font-semibold text-[var(--ink-muted)]">Where</dt>
            <dd className="text-[var(--ink-primary)]">
              {proposal.where}
              {proposal.replaces && proposal.categoryName ? ` · ${proposal.categoryName}` : ""}
            </dd>
          </div>
          {proposal.caption ? (
            <div>
              <dt className="text-sm font-semibold text-[var(--ink-muted)]">Caption</dt>
              <dd className="text-[var(--ink-primary)]">{proposal.caption}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-sm font-semibold text-[var(--ink-muted)]">Description for screen readers</dt>
            <dd className="text-[var(--ink-primary)]">{proposal.altText}</dd>
          </div>
        </dl>
        {errorLine}
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            className="btn-island min-h-14 justify-center gap-2 text-base"
            disabled={isPending || !photo}
            onClick={() =>
              run(async () => {
                const formData = new FormData();
                formData.set("id", proposal.id);
                formData.set("photo", photo as File);
                const result = await props.approve(formData);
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
        if (!photo) return;
        run(async () => {
          const formData = new FormData();
          formData.set("text", text);
          formData.set("photo", photo);
          const result = await props.propose(formData);
          if (!result.ok) {
            setError(result.message);
            return;
          }
          if (result.kind === "question") {
            setNotice(result.reply);
            return;
          }
          setNotice(null);
          setStep({ kind: "review", proposal: result });
        });
      }}
    >
      <h2 className="studio-h2">Add or swap a photo</h2>
      <label
        htmlFor={fileId}
        className="btn-soft flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 text-base"
      >
        <ImagePlus className="h-5 w-5" aria-hidden="true" />
        {photo ? "Choose a different photo" : "Choose a photo"}
      </label>
      <input
        id={fileId}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          run(async () => {
            try {
              const small = await shrinkPhoto(file);
              setPhoto(small);
              setPreviewUrl(URL.createObjectURL(small));
            } catch {
              setError("I couldn't open that photo. Try another one.");
            }
          });
        }}
      />
      {previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- local preview of the chosen photo
        <img alt="The photo you chose" className="max-h-64 w-full rounded-[14px] object-contain" src={previewUrl} />
      ) : null}
      <label htmlFor={noteId} className="block text-base font-semibold text-[var(--ink-primary)]">
        What should I do with it?
      </label>
      <textarea
        id={noteId}
        className="field-input min-h-24 w-full text-base"
        maxLength={1000}
        placeholder="Example: Add this wedding cake to the gallery"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <MicButton onText={(heard) => setText(appendSpoken(text, heard).slice(0, 1000))} />
      {notice ? (
        <p role="status" className="rounded-[14px] bg-[var(--bg-inset)] p-4 text-base text-[var(--ink-primary)]">
          {notice}
        </p>
      ) : null}
      {errorLine}
      <button
        type="submit"
        className="btn-island min-h-14 w-full justify-center text-base"
        disabled={isPending || !photo || text.trim().length < 3}
      >
        {isPending ? "Working on it… about 10 seconds" : "Show me"}
      </button>
      <p className="text-sm text-[var(--ink-muted)]">Nothing goes on your site until you tap Approve.</p>
    </form>
  );
}
