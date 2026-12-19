import Link from "next/link";

import { DecisionCard } from "@/components/admin/decisions/decision-card";
import { getOpenDecisions, toDecisionCardData } from "@/lib/decisions/server";

const BOARD_LIMIT = 3;

// Top of the Board: up to 3 open questions with their answer buttons. Hidden when nothing is open.
export async function DecisionsBoardCard() {
  const open = await getOpenDecisions();

  if (open.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="board-decisions-heading" className="mb-4 space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="board-decisions-heading" className="studio-h2">
          {open.length} {open.length === 1 ? "question" : "questions"} for you
        </h2>
        <Link
          href="/admin/decisions"
          className="inline-flex min-h-11 items-center text-base font-medium text-[var(--ink-secondary)] underline-offset-4 hover:underline"
        >
          See all
        </Link>
      </div>
      {open.slice(0, BOARD_LIMIT).map((row) => (
        <DecisionCard key={row.id} decision={toDecisionCardData(row)} via="app" />
      ))}
    </section>
  );
}
