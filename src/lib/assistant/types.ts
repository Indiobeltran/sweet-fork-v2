// Shared shapes for every "type what changed, preview, approve, undo" assistant.

export type PreviewChange = {
  after: string;
  before: string;
  label: string;
  page?: string;
};

export type ProposeResult =
  | { ok: false; message: string }
  | {
      ok: true;
      changes: PreviewChange[];
      /** Shown with a required checkbox before Approve works. */
      confirmMessage: string | null;
      id: string;
      kind: "changes" | "handoff" | "question";
      reply: string;
      summary: string;
    };

export type ApplyResult = { ok: true; dryRun: boolean; message: string } | { ok: false; message: string };

export type AssistantInput = { text: string };
