import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type AdminPageHeaderProps = {
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  description?: ReactNode;
  eyebrow?: string;
  hideTitleOnMobile?: boolean;
  meta?: ReactNode;
  title: string;
};

export function AdminPageHeader({
  actions,
  children,
  className,
  description,
  hideTitleOnMobile = false,
  meta,
  title,
}: Readonly<AdminPageHeaderProps>) {
  return (
    <section className={cn("pass-card !rounded-[20px] !p-4 sm:!p-5", className)}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className={cn("min-w-0", hideTitleOnMobile && !description ? "hidden sm:block" : "")}>
          <h2 className={cn("studio-h1", hideTitleOnMobile ? "hidden sm:block" : "")}>{title}</h2>
          {description ? (
            <div className="mt-1.5 max-w-3xl text-sm leading-6 text-[var(--ink-secondary)]">
              {description}
            </div>
          ) : null}
        </div>

        {actions || meta ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 lg:justify-end">
            {meta ? (
              <div className="rounded-full border border-[var(--hairline)] bg-[var(--bg-inset)] px-3.5 py-1.5 text-xs font-medium text-[var(--ink-secondary)]">
                {meta}
              </div>
            ) : null}
            {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
          </div>
        ) : null}
      </div>

      {children ? <div className="mt-3.5 space-y-3">{children}</div> : null}
    </section>
  );
}
