import type { ComponentProps, ReactNode } from "react";

import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

// v4-only label style: sentence case, 14px, normal tracking. The shared Label stays unchanged.
export const V4_LABEL_CLASS =
  "mb-2 block text-sm font-semibold normal-case leading-5 tracking-normal text-charcoal/90";

const OPTIONAL_SUFFIX = /\s*\(optional\)\s*$/i;

function splitOptionalSuffix(children: ReactNode): {
  content: ReactNode;
  optional: boolean;
} {
  if (typeof children === "string" && OPTIONAL_SUFFIX.test(children)) {
    return { content: children.replace(OPTIONAL_SUFFIX, ""), optional: true };
  }

  return { content: children, optional: false };
}

export function V4OptionalMark() {
  return (
    <span className="ml-1 font-normal text-charcoal/60">(optional)</span>
  );
}

export function V4FieldLabel({
  children,
  required = false,
  optional = false,
  className,
  ...props
}: ComponentProps<typeof Label> & { required?: boolean; optional?: boolean }) {
  const split = splitOptionalSuffix(children);
  const showOptional = optional || split.optional;

  return (
    <Label {...props} className={cn(V4_LABEL_CLASS, className)}>
      <span>{split.content}</span>
      {required ? (
        <span className="ml-1 text-rose-700" aria-label="required">
          *
        </span>
      ) : null}
      {showOptional && !required ? <V4OptionalMark /> : null}
    </Label>
  );
}

// Inline field error for v4. It is not a live region: a failed Continue/Send focuses the field
// (which reads this message through aria-describedby), and blur errors are announced once by the
// wizard's single polite live region.
export function V4InlineError({ id, message }: { id?: string; message?: string }) {
  if (!message) {
    return null;
  }

  return (
    <p id={id} className="mt-2 text-sm leading-5 text-rose-700">
      {message}
    </p>
  );
}
