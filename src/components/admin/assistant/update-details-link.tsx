import { Sparkles } from "lucide-react";
import Link from "next/link";

/** "Update details" button for inquiry and order cards. */
export function UpdateDetailsLink({ id, type }: Readonly<{ id: string; type: "inquiry" | "order" }>) {
  return (
    <Link className="btn-soft inline-flex min-h-11 items-center gap-2" href={`/admin/update-details/${type}/${id}`}>
      <Sparkles aria-hidden className="h-4 w-4" />
      Update details
    </Link>
  );
}
