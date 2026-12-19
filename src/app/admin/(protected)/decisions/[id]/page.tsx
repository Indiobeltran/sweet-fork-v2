import Link from "next/link";
import { z } from "zod";

import { DecisionCard } from "@/components/admin/decisions/decision-card";
import { findPickedOption, parseDecisionOptions } from "@/lib/decisions/core";
import { getDecisionById, getOpenDecisionCount, toDecisionCardData } from "@/lib/decisions/server";

export const metadata = {
  robots: { follow: false, index: false },
  title: "Decision · Sweet Fork Studio",
};

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ pick?: string | string[] }>;
};

// GET only reads. ?pick=B preselects an answer; nothing is saved until Confirm.
export default async function AdminDecisionPage({ params, searchParams }: PageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const decision = z.string().uuid().safeParse(id).success ? await getDecisionById(id) : null;

  if (!decision) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 pb-28">
        <h1 className="studio-h1">Question not found</h1>
        <p className="pass-card !rounded-[20px] !p-5 text-base text-[var(--ink-secondary)]">
          This link doesn&apos;t match a question anymore. Nothing to do.
        </p>
        <Link href="/admin/decisions" className="btn-soft min-h-12 w-full text-base">
          See all questions
        </Link>
      </div>
    );
  }

  const rawPick = Array.isArray(query.pick) ? query.pick[0] : query.pick;
  const pick = findPickedOption(parseDecisionOptions(decision.options), rawPick)?.letter ?? null;
  const openCount = await getOpenDecisionCount();
  const otherOpen = Math.max(0, openCount - (decision.status === "open" ? 1 : 0));

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-28">
      {decision.kind === "correction" ? (
        <section className="pass-card !rounded-[20px] !p-5">
          <h1 className="text-lg font-semibold text-[var(--ink-primary)]">{decision.title}</h1>
          <p className="mt-1 text-base text-[var(--ink-secondary)]">You reported: {decision.answer_note}</p>
        </section>
      ) : (
        <DecisionCard
          decision={toDecisionCardData(decision)}
          initialPick={pick}
          via={rawPick ? "email_link" : "app"}
        />
      )}

      <Link href="/admin/decisions" className="btn-soft min-h-12 w-full text-base">
        {otherOpen > 0 ? `See all questions (${otherOpen} more)` : "See all questions"}
      </Link>
    </div>
  );
}
