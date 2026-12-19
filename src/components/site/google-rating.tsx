import { Star } from "lucide-react";

import { cn } from "@/lib/utils";

// Rating and count come from the "Google reviews" site setting, so they are edited in Admin, not here.
export function GoogleRating({
  className,
  count,
  rating,
  url,
}: Readonly<{ className?: string; count: string; rating: string; url: string }>) {
  if (!rating || !count || !url) {
    return null;
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "inline-flex min-h-11 items-center gap-2 text-sm text-charcoal/80 underline decoration-gold/70 underline-offset-4 hover:text-charcoal",
        className,
      )}
    >
      <Star className="h-4 w-4 fill-gold text-gold" aria-hidden="true" />
      <span>
        <span className="font-semibold text-charcoal">{rating}</span> stars from {count} Google reviews
      </span>
    </a>
  );
}
