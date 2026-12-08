import { ThemeToggle } from "@repo/ui/complex-components/ThemeToggle";
import { BrandLockup } from "@repo/ui/components/BrandMark";
import { useFlatGround } from "@repo/ui/hooks/use-flat-ground";
import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";
import { useRoute } from "wouter";
import { authPaths } from "@/app/route-paths";
import ServerLine from "./ServerLine";

type AuthLayoutProps = {
  children: ReactNode;
  /** Off: below `sm` the page's own top bar takes the brand bar's place. */
  phoneHeader?: boolean;
};

/**
 * Flat ground with a brand bar over one centered column.
 * Below `sm` it is a top-aligned column: a page can pin a footer with `mt-auto`.
 * The server line closes every auth screen: it is where an account would live.
 */
export default function AuthLayout({ children, phoneHeader = true }: AuthLayoutProps) {
  // The welcome shows its own large icon.
  useFlatGround();
  const [welcome] = useRoute(authPaths.welcome);
  return (
    <div className="flex min-h-dvh flex-col">
      <header
        className={cn(
          "pointer-events-none sticky top-0 z-bar mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-[max(env(safe-area-inset-top),clamp(0.75rem,4dvh,2.5rem))] *:pointer-events-auto sm:px-10",
          !phoneHeader && "max-sm:hidden",
        )}
      >
        <BrandLockup className={welcome ? "invisible" : undefined} />
        <ThemeToggle />
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col content-center items-center gap-[clamp(1rem,4dvh,2rem)] px-5 py-[clamp(0.75rem,3dvh,2rem)] max-sm:items-stretch sm:justify-center sm:px-10">
        {children}
      </main>
      <footer className="mx-auto flex w-full max-w-6xl justify-center px-5 pb-[max(env(safe-area-inset-bottom),clamp(0.75rem,3dvh,2rem))] sm:justify-end sm:px-10">
        <ServerLine />
      </footer>
    </div>
  );
}
