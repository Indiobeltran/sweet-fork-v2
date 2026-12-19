type Testimonial = { context: string; name: string; quote: string };

function TestimonialCard({ item }: { item: Testimonial }) {
  return (
    <figure className="border-l border-gold/60 pl-5">
      <blockquote className="text-base leading-7 text-charcoal/80">&ldquo;{item.quote}&rdquo;</blockquote>
      <figcaption className="mt-3 text-sm text-charcoal/70">
        <span className="font-semibold text-charcoal">{item.name}</span> · {item.context}
      </figcaption>
    </figure>
  );
}

// Static reviews: the first three are always visible, the rest open in place (no autoplay).
export function TestimonialList({
  className,
  testimonials,
}: Readonly<{ className?: string; testimonials: Testimonial[] }>) {
  const lead = testimonials.slice(0, 3);
  const rest = testimonials.slice(3);

  return (
    <div className={className}>
      <div className="grid gap-8 md:grid-cols-3">
        {lead.map((item) => (
          <TestimonialCard key={item.name + item.quote.slice(0, 24)} item={item} />
        ))}
      </div>
      {rest.length > 0 ? (
        <details className="group mt-8">
          <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-full text-sm font-semibold text-charcoal underline decoration-gold/70 underline-offset-4">
            <span className="group-open:hidden">Read {rest.length} more reviews</span>
            <span className="hidden group-open:inline">Show fewer reviews</span>
          </summary>
          <div className="mt-8 grid gap-8 md:grid-cols-3">
            {rest.map((item) => (
              <TestimonialCard key={item.name + item.quote.slice(0, 24)} item={item} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
