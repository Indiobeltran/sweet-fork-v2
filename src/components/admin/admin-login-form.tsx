"use client";

import { ArrowRight, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { createClient } from "@/lib/supabase/browser";

type AdminLoginFormProps = {
  disabled?: boolean;
  // Already checked by getSafeAdminNextPath on the server.
  nextPath?: string | null;
};

export function AdminLoginForm({ disabled = false, nextPath = null }: AdminLoginFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      const supabase = createClient();
      const email = String(formData.get("email") ?? "").trim();
      const password = String(formData.get("password") ?? "");

      if (!supabase) {
        setError("Studio sign-in is not available until Supabase is configured for this workspace.");
        return;
      }

      setError(null);

      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (signInError) {
        setError(
          "We couldn’t sign you in with those details. Please check your email and password.",
        );
        return;
      }

      router.replace(nextPath ?? "/admin");
      router.refresh();
    });
  }

  return (
    <form action={handleSubmit} className="space-y-4">
      <div className="field-group">
        <div className="field-row">
          <label htmlFor="email" className="field-label">
            Email address
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            disabled={disabled || isPending}
            placeholder="melissa@thesweetfork.com"
            required
            className="field-input"
          />
        </div>

        <div className="field-row">
          <label htmlFor="password" className="field-label">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            enterKeyHint="go"
            disabled={disabled || isPending}
            placeholder="Enter your password"
            required
            className="field-input"
          />
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-[12px] border border-[var(--brand-rose)]/35 bg-[var(--brand-rose-soft)] px-3.5 py-2.5 text-sm leading-5 text-[var(--brand-rose-deep)]"
        >
          {error}
        </p>
      ) : null}

      <button type="submit" disabled={disabled || isPending} className="btn-island w-full">
        <span className="btn-island-circle" aria-hidden="true">
          {isPending ? (
            <LoaderCircle className="h-4 w-4 animate-spin" strokeWidth={2} />
          ) : (
            <ArrowRight className="h-4 w-4" strokeWidth={2} />
          )}
        </span>
        <span>{isPending ? "Opening Studio..." : "Open Studio"}</span>
      </button>
    </form>
  );
}
