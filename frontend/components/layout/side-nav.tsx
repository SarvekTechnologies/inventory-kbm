"use client";

import { Menu, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Role } from "@/shared/roles";
import { cn } from "@/frontend/lib/cn";
import { NAV } from "@/frontend/components/layout/nav";
import { usePendingDamageCount } from "@/frontend/queries/damage";
import { usePendingSlipCountQuery } from "@/frontend/queries/pending-slips";

function PendingSlipsBadge() {
  const count = usePendingSlipCountQuery(true).data;
  if (!count) return null;
  return (
    <span className="tabular rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground" aria-label={`${count} awaiting review`}>
      {count >= 100 ? "99+" : count}
    </span>
  );
}

function PendingDamageBadge() {
  const count = usePendingDamageCount().data;
  if (!count) return null;
  return (
    <span className="tabular rounded-full bg-danger px-1.5 text-xs font-semibold text-white" aria-label={`${count} damage reports waiting`}>
      {count >= 100 ? "99+" : count}
    </span>
  );
}

function isActive(pathname: string, href: string, home: string) {
  return href === home ? pathname === home : pathname === href || pathname.startsWith(`${href}/`);
}

interface NavLinksProps {
  area: Role;
  onNavigate?: () => void;
}

/**
 * The links render in the static shell without highlighting; the version
 * that reads the URL (usePathname) streams in behind Suspense, as Cache
 * Components requires for dynamic routes such as /admin/products/[id].
 */
function NavLinks(props: NavLinksProps) {
  return (
    <Suspense fallback={<NavList {...props} pathname={null} />}>
      <ActiveNavList {...props} />
    </Suspense>
  );
}

function ActiveNavList(props: NavLinksProps) {
  return <NavList {...props} pathname={usePathname()} />;
}

function NavList({ area, onNavigate, pathname }: NavLinksProps & { pathname: string | null }) {
  const sections = NAV[area];
  const home = sections[0]?.items[0]?.href ?? "/";
  // Only the most specific match is highlighted (/staff/slips/new vs /staff/slips).
  const activeHref =
    pathname === null
      ? null
      : (sections
          .flatMap((s) => s.items.map((i) => i.href))
          .filter((href) => isActive(pathname, href, home))
          .sort((a, b) => b.length - a.length)[0] ?? null);
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {sections.map((section, i) => (
        <div key={section.title ?? i} className="flex flex-col gap-1">
          {section.title && (
            <p className="px-3 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">{section.title}</p>
          )}
          {section.items.map(({ href, label, icon: Icon, badge }) => {
            const active = href === activeHref;
            return (
              <Link
                key={href}
                href={href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-control px-3 py-2 text-base font-medium transition-colors lg:min-h-0 lg:text-sm",
                  "focus-visible:outline-2 focus-visible:outline-ring",
                  active ? "bg-info-soft text-primary" : "text-muted hover:bg-surface-muted hover:text-foreground",
                )}
              >
                <Icon className="size-5 shrink-0 lg:size-4" aria-hidden />
                <span className="flex-1">{label}</span>
                {badge === "pendingSlips" && <PendingSlipsBadge />}
                {badge === "pendingDamage" && <PendingDamageBadge />}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** Desktop: persistent sidebar. */
export function SideNav({ area }: { area: Role }) {
  return (
    <aside className="hidden w-56 shrink-0 border-r border-border px-3 py-6 lg:block">
      <div className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain pr-1">
        <NavLinks area={area} />
      </div>
    </aside>
  );
}

/** Mobile/tablet: menu button + slide-in drawer. */
export function MobileNav({ area }: { area: Role }) {
  // Links close the drawer via onNavigate.
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    // The page behind must not scroll while the menu is open.
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open]);

  if (NAV[area].flatMap((s) => s.items).length <= 1) return null;

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open menu"
        aria-expanded={open}
        className="-ml-1 rounded-control p-2 text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Menu className="size-5" />
      </button>
      {/* Portal: the header's backdrop-filter would otherwise become the
          containing block for this fixed overlay and clip it. */}
      {typeof document !== "undefined" &&
        createPortal(
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-40">
            <motion.div
              className="absolute inset-0 bg-black/40"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
              aria-hidden
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Menu"
              className="absolute inset-y-0 left-0 flex h-dvh w-72 max-w-[85vw] flex-col border-r border-border bg-surface shadow-xl"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "tween", duration: 0.2, ease: "easeOut" }}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
                <span className="font-semibold">Menu</span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close menu"
                  className="rounded-control p-2.5 text-muted hover:bg-surface-muted hover:text-foreground"
                  autoFocus
                >
                  <X className="size-5" />
                </button>
              </div>
              {/* Only this part scrolls, so every link can be reached on a small phone. */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]" data-testid="mobile-nav-scroll">
                <NavLinks area={area} onNavigate={() => setOpen(false)} />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
