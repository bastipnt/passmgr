import { cn } from "@repo/ui/lib/utils";
import { BRAND_GLYPH } from "@repo/ui-shared";

/** The otter on a solid accent tile. Size via `className` (default 36px). */
function BrandMark({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="brand-mark"
      aria-hidden
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-[30%] bg-primary text-primary-foreground",
        className,
      )}
      {...props}
    >
      <svg viewBox={BRAND_GLYPH.viewBox} fill="currentColor" className="size-[82%]">
        <path d={BRAND_GLYPH.path} />
      </svg>
    </span>
  );
}

/** Brand mark plus the "Lutrel" wordmark. */
function BrandLockup({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="brand-lockup"
      className={cn("inline-flex items-center gap-3", className)}
      {...props}
    >
      <BrandMark />
      <span className="font-bold font-display text-xl tracking-[-0.02em]">Lutrel</span>
    </span>
  );
}

export { BrandLockup, BrandMark };
