import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type AdminSectionCardProps = {
  children: ReactNode;
  className?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  description?: string;
  title: string;
};

export function AdminSectionCard({
  children,
  className,
  collapsible = false,
  defaultOpen = true,
  description,
  title,
}: Readonly<AdminSectionCardProps>) {
  if (collapsible) {
    return (
      <details
        open={defaultOpen}
        className={cn("pass-card group !rounded-[20px] !p-4 sm:!p-5", className)}
      >
        <summary className="flex cursor-pointer list-none items-start justify-between gap-4 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0 space-y-1">
            <h2 className="studio-h2">{title}</h2>
            {description ? (
              <p className="max-w-3xl text-sm leading-6 text-[var(--ink-secondary)]">
                {description}
              </p>
            ) : null}
          </div>

          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] transition group-open:bg-[var(--ink-primary)] group-open:text-[var(--bg-canvas)]">
            <ChevronDown
              aria-hidden="true"
              className="h-4 w-4 transition group-open:rotate-180"
              strokeWidth={1.75}
            />
          </span>
        </summary>

        <div className="mt-4">{children}</div>
      </details>
    );
  }

  return (
    <section className={cn("pass-card !rounded-[20px] !p-4 sm:!p-5", className)}>
      <div className="space-y-1">
        <h2 className="studio-h2">{title}</h2>
        {description ? (
          <p className="max-w-3xl text-sm leading-6 text-[var(--ink-secondary)]">{description}</p>
        ) : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}
