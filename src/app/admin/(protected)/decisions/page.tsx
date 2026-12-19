import Link from "next/link";

import { DecisionCard } from "@/components/admin/decisions/decision-card";
import { formatBusinessDate } from "@/lib/business-time";
import { getOpenDecisions, getRecentDecisionHistory, toDecisionCardData } from "@/lib/decisions/server";

export const metadata = {
  robots: { follow: false, index: false },
  title: "Decisions · Sweet Fork Studio",
};

function formatAnsweredAt(value: string | null) {
  return value ? formatBusinessDate(new Date(value), { day: "numeric", month: "short", weekday: "short" }) : "";
}

export default async function AdminDecisionsPage() {
  const [open, history] = await Promise.all([getOpenDecisions(), getRecentDecisionHistory()]);
  const heading =
    open.length === 0 ? "You're all caught up." : `${open.length} ${open.length === 1 ? "question" : "questions"} for you`;

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-28">
      <h1 className="studio-h1">{heading}</h1>

      {open.length === 0 ? (
        <p className="pass-card !rounded-[20px] !p-5 text-base leading-7 text-[var(--ink-secondary)]">
          Nothing needs you right now. New questions from Forky show up here.
        </p>
      ) : (
        <div className="space-y-3">
          {open.map((row) => (
            <DecisionCard key={row.id} decision={toDecisionCardData(row)} via="app" />
          ))}
        </div>
      )}

      {history.length > 0 ? (
        <details className="pass-card !rounded-[20px] !p-4 sm:!p-5">
          <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-[var(--ink-primary)]">
            Answered ({history.length})
          </summary>
          <ul className="mt-2 divide-y divide-[var(--hairline)]">
            {history.map((row) => (
              <li key={row.id}>
                <Link href={`/admin/decisions/${row.id}`} className="block py-3">
                <p className="text-sm text-[var(--ink-muted)]">
                  {formatAnsweredAt(row.answered_at)}
                  {row.is_test ? " · TEST" : ""}
                </p>
                <p className="text-base font-medium text-[var(--ink-primary)]">{row.title}</p>
                <p className="text-base text-[var(--ink-secondary)]">
                  {row.kind === "correction"
                    ? `You reported: ${row.question === row.answer_note ? row.question : `${row.question}. ${row.answer_note ?? ""}`}`
                    : `Answer: ${row.answer_label ?? row.answer_note}`}
                </p>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
