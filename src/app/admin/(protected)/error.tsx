"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function AdminError({ error, reset }: Readonly<{ error: Error & { digest?: string }; reset: () => void }>) {
  useEffect(() => {
    console.error("Admin page error", error.digest ?? "");
  }, [error]);

  return (
    <div role="alert" className="pass-card !rounded-[20px] !p-5">
      <h2 className="studio-h1">This page couldn&apos;t load.</h2>
      <p className="mt-2 text-base text-[var(--ink-secondary)]">Nothing was changed. Try again.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-island" onClick={reset}>
          Try again
        </button>
        <Link href="/admin" className="btn-soft">
          Back to Board
        </Link>
      </div>
    </div>
  );
}
