"use client";

import { ChevronRight, Menu } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { memo, Suspense, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type { Role } from "@/shared/roles";
import { cn } from "@/frontend/lib/cn";
import { NAV, type NavSection } from "@/frontend/components/layout/nav";

const LazyNavBadge = dynamic(
  () => import("@/frontend/components/layout/nav-badges").then((m) => m.NavBadge),
  { ssr: false },
);

const LazyMobileNavDrawer = dynamic(
  () => import("@/frontend/components/layout/mobile-nav-drawer").then((m) => m.MobileNavDrawer),
  { ssr: false },
);

const SUBMENU_STORAGE_KEY = "kbm:sidebar-open-sections:v1";
const EMPTY_SECTIONS: string[] = [];
const submenuListeners = new Set<() => void>();
let cachedSubmenuRaw: string | null = null;
let cachedSubmenuList: string[] = EMPTY_SECTIONS;

function getSubmenuSnapshot(): string[] {
  if (typeof window === "undefined") return EMPTY_SECTIONS;
  try {
    const raw = window.sessionStorage.getItem(SUBMENU_STORAGE_KEY);
    if (raw === cachedSubmenuRaw) return cachedSubmenuList;
    cachedSubmenuRaw = raw;
    if (!raw) {
      cachedSubmenuList = EMPTY_SECTIONS;
      return cachedSubmenuList;
    }
    const parsed = JSON.parse(raw);
    cachedSubmenuList = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : EMPTY_SECTIONS;
    return cachedSubmenuList;
  } catch {
    return EMPTY_SECTIONS;
  }
}

function getSubmenuServerSnapshot(): string[] {
  return EMPTY_SECTIONS;
}

function subscribeSubmenu(cb: () => void): () => void {
  submenuListeners.add(cb);
  return () => submenuListeners.delete(cb);
}

function writeOpenSections(next: string[]) {
  const raw = JSON.stringify(next);
  cachedSubmenuRaw = raw;
  cachedSubmenuList = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(SUBMENU_STORAGE_KEY, raw);
    } catch {
      // Ignore storage errors in private browsing
    }
  }
  for (const cb of submenuListeners) cb();
}

function splitHref(href: string): { path: string; view: string | null } {
  const [path, query] = href.split("?");
  if (!query) return { path: path!, view: null };
  const params = new URLSearchParams(query);
  return { path: path!, view: params.get("view") };
}

function isActive(pathname: string, viewParam: string | null, href: string, home: string) {
  const target = splitHref(href);
  if (target.view !== null) {
    return pathname === target.path && viewParam === target.view;
  }
  if (href === "/admin/reports") {
    return pathname === "/admin/reports" && (!viewParam || viewParam === "exports" || viewParam === "company");
  }
  return href === home ? pathname === home : pathname === target.path || pathname.startsWith(`${target.path}/`);
}

interface NavLinksProps {
  area: Role;
  onNavigate?: () => void;
}

/**
 * The links render in the static shell without highlighting; the version
 * that reads the URL (usePathname / useSearchParams) streams in behind Suspense,
 * as Cache Components requires for dynamic routes such as /admin/products/[id].
 */
function NavLinks(props: NavLinksProps) {
  return (
    <Suspense fallback={<NavList {...props} pathname={null} viewParam={null} />}>
      <ActiveNavList {...props} />
    </Suspense>
  );
}

function ActiveNavList(props: NavLinksProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return <NavList {...props} pathname={pathname} viewParam={searchParams.get("view")} />;
}

const NavSectionBlock = memo(function NavSectionBlock({
  section,
  activeHref,
  pathname,
  isOpen,
  onToggle,
  onNavigate,
}: {
  section: NavSection;
  activeHref: string | null;
  pathname: string | null;
  isOpen: boolean;
  onToggle: (title: string) => void;
  onNavigate?: () => void;
}) {
  const collapsible = Boolean(section.title);

  return (
    <div className="flex flex-col gap-1">
      {section.title && (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => onToggle(section.title!)}
          className="flex w-full items-center justify-between rounded-control px-3 py-1.5 text-left text-xs font-semibold tracking-wide text-muted uppercase transition-colors hover:bg-surface-muted/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span>{section.title}</span>
          <ChevronRight
            className={cn("size-3.5 shrink-0 transition-transform duration-150", isOpen && "rotate-90")}
            aria-hidden
          />
        </button>
      )}
      {(!collapsible || isOpen) && (
        <div className="flex flex-col gap-0.5">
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
                <span className="flex-1 truncate">{label}</span>
                {badge && pathname !== null && <LazyNavBadge kind={badge} pathname={pathname} />}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
});

function NavList({
  area,
  onNavigate,
  pathname,
  viewParam,
}: NavLinksProps & { pathname: string | null; viewParam: string | null }) {
  const sections = NAV[area];
  const home = sections[0]?.items[0]?.href ?? "/";
  const openSections = useSyncExternalStore(subscribeSubmenu, getSubmenuSnapshot, getSubmenuServerSnapshot);

  const activeHref = useMemo(() => {
    if (pathname === null) return null;
    return (
      sections
        .flatMap((s) => s.items.map((i) => i.href))
        .filter((href) => isActive(pathname, viewParam, href, home))
        .sort((a, b) => b.length - a.length)[0] ?? null
    );
  }, [sections, pathname, viewParam, home]);

  const activeSectionTitle = useMemo(() => {
    if (!activeHref) return null;
    return sections.find((s) => s.title && s.items.some((i) => i.href === activeHref))?.title ?? null;
  }, [sections, activeHref]);

  const toggleSection = useCallback((title: string) => {
    const current = getSubmenuSnapshot();
    const next = current.includes(title) ? current.filter((t) => t !== title) : [...current, title];
    writeOpenSections(next);
  }, []);

  return (
    <nav aria-label="Main" className="flex flex-col gap-3.5">
      {sections.map((section, i) => {
        const isOpen = !section.title || openSections.includes(section.title) || section.title === activeSectionTitle;
        return (
          <NavSectionBlock
            key={section.title ?? i}
            section={section}
            activeHref={activeHref}
            pathname={pathname}
            isOpen={isOpen}
            onToggle={toggleSection}
            onNavigate={onNavigate}
          />
        );
      })}
    </nav>
  );
}

/** Desktop: persistent sidebar with lazy-loaded submenus and zero startup blocking. */
export function SideNav({ area }: { area: Role }) {
  return (
    <aside className="hidden w-56 shrink-0 border-r border-border px-3 py-6 lg:block">
      <div className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain pr-1">
        <NavLinks area={area} />
      </div>
    </aside>
  );
}

/** Mobile/tablet: menu button + lazy-loaded slide-in drawer. */
export function MobileNav({ area }: { area: Role }) {
  const [open, setOpen] = useState(false);
  const [mountedDrawer, setMountedDrawer] = useState(false);

  if (NAV[area].flatMap((s) => s.items).length <= 1) return null;

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => {
          setMountedDrawer(true);
          setOpen(true);
        }}
        aria-label="Open menu"
        aria-expanded={open}
        className="-ml-1 rounded-control p-2 text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Menu className="size-5" />
      </button>
      {mountedDrawer && (
        <LazyMobileNavDrawer open={open} onClose={() => setOpen(false)}>
          <NavLinks area={area} onNavigate={() => setOpen(false)} />
        </LazyMobileNavDrawer>
      )}
    </div>
  );
}
