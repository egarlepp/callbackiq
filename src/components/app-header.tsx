"use client";

import { BackgroundRuns } from "@/components/background-runs";
import { HeaderMark } from "@/components/brand-mark";
import { BookOpen, ChevronDown, Lock, Moon, Sun, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { themeCookie } from "@/lib/theme";
import { activeHref, groupLinks, isGroup, NAV, USER_MENU, NAV_P_LABELS, type NavGroup, type NavLink, type NavP } from "./nav";
import { PAGE_GUTTER } from "./page-gutter";
import { SearchEverywhere } from "./search-everywhere";
import { VersionBadge } from "./version-badge";
import { rememberLookAction } from "@/app/look-actions";

export { NAV } from "./nav";

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

const linkClass = (active: boolean) =>
  `flex h-11 items-center gap-1 px-2.5 text-[15px] font-semibold 2xl:px-3 ${
    active ? "text-white shadow-[inset_0_-2px_0_var(--brand-accent)]" : "text-on-brand-muted hover:text-white"
  }`;

function MenuLink({ item, current, close }: { item: NavLink; current: string | null; close: () => void }) {
  const Icon = item.icon;
  return (
    <li>
      <Link
        href={item.href}
        onClick={close}
        aria-current={item.href === current ? "page" : undefined}
        className={`flex items-start gap-3 rounded-md px-2.5 py-2 hover:bg-navy-line ${item.href === current ? "bg-navy-line" : ""}`}
      >
        {Icon ? (
          <span className={`grid size-8 shrink-0 place-items-center rounded-md ${item.p ? P_ICON[item.p] : "bg-navy-line text-teal"}`} aria-hidden title={item.p ? NAV_P_LABELS[item.p] : undefined}>
            <Icon className="size-[18px]" />
          </span>
        ) : null}
        <span className="min-w-0">
          <span className="block text-sm font-bold text-white">{item.label}</span>
          {item.hint ? <span className="block text-xs text-on-brand-muted">{item.hint}</span> : null}
        </span>
      </Link>
    </li>
  );
}

function NavMenu({ group, current, openLabel, setOpenLabel }: {
  group: NavGroup;
  current: string | null;
  openLabel: string | null;
  setOpenLabel: (label: string | null) => void;
}) {
  const open = openLabel === group.label;
  const close = useCallback(() => setOpenLabel(null), [setOpenLabel]);
  const ref = useOutsideClose(open, close);
  const active = groupLinks(group).some((i) => i.href === current);
  const id = `nav-${group.label.toLowerCase()}`;
  return (
    <div ref={ref} className="relative">
      <button title={`Open the ${group.label} menu`}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpenLabel(open ? null : group.label)}
        className={linkClass(active)}
      >
        {group.label}
        <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="on-navy absolute left-0 z-30 mt-1 w-80 rounded-lg border border-navy-trace bg-navy-2 p-1.5 shadow-xl">
          {group.sections.map((section, i) => (
            <div key={section.title ?? i}>
              {section.title ? (
                <p className="px-2.5 pt-2 pb-1 text-[11px] font-bold tracking-[0.12em] text-[#8FA3BA] uppercase">{section.title}</p>
              ) : null}
              <ul>
                {section.items.map((item) => (
                  <MenuLink key={item.href} item={item} current={current} close={close} />
                ))}
              </ul>
            </div>
          ))}
          <PLegend ps={[...new Set(groupLinks(group).flatMap((i) => (i.p ? [i.p] : [])))]} />
        </div>
      ) : null}
    </div>
  );
}

/** Menu icons are tinted by the part of the loop the page serves. */
const P_ICON: Record<NavP, string> = {
  prepare: "bg-people-soft text-people",
  practice: "bg-process-soft text-process",
  prove: "bg-product-soft text-product",
};
const P_DOT: Record<NavP, string> = { prepare: "bg-people", practice: "bg-process", prove: "bg-product" };

/** The key under a menu: which colors mean Prepare, Practice and Prove, for the ones the menu uses. */
function PLegend({ ps }: { ps: NavP[] }) {
  if (!ps.length) return null;
  return (
    <p className="mt-1 flex gap-3 border-t border-navy-line px-2.5 pt-2 pb-1 text-[11px] font-bold text-on-brand-muted">
      {(["prepare", "practice", "prove"] as const)
        .filter((p) => ps.includes(p))
        .map((p) => (
          <span key={p} className="flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${P_DOT[p]}`} aria-hidden />
            {NAV_P_LABELS[p]}
          </span>
        ))}
    </p>
  );
}

/** What the header shows about you: your photo or initials, and the facts waiting for you. */
export interface HeaderMe {
  name: string | null;
  photoVersion: string | null;
  factsToVerify: number;
}

export function initials(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase();
}

export function Avatar({ name, photoVersion, className }: { name: string | null; photoVersion: string | null; className: string }) {
  if (photoVersion) {
    // Served decrypted from the vault by /api/profile/photo, so not a static asset next/image could optimize.
    return <img src={`/api/profile/photo?v=${photoVersion}`} alt="" className={`${className} rounded-full object-cover`} />;
  }
  const letters = initials(name);
  return (
    <span className={`${className} grid place-items-center rounded-full bg-[#CFE7EC] font-extrabold text-navy`} aria-hidden>
      {letters || <UserRound className="size-1/2" />}
    </span>
  );
}

function UserMenu({ me, current, openLabel, setOpenLabel, lockAction }: {
  me: HeaderMe;
  current: string | null;
  openLabel: string | null;
  setOpenLabel: (label: string | null) => void;
  lockAction: () => Promise<void>;
}) {
  const open = openLabel === "__me";
  const close = useCallback(() => setOpenLabel(null), [setOpenLabel]);
  const ref = useOutsideClose(open, close);
  const active = USER_MENU.some((i) => i.href === current);
  const first = me.name?.trim().split(/\s+/)[0] ?? "";
  return (
    <div ref={ref} className="relative">
      <button title="Profile, settings, guide and theme"
        type="button"
        aria-expanded={open}
        aria-controls="nav-me"
        aria-label={`Your profile and settings${me.factsToVerify ? `, ${me.factsToVerify} facts to verify` : ""}`}
        onClick={() => setOpenLabel(open ? null : "__me")}
        className={`relative flex h-12 items-center gap-2 rounded-full border bg-navy-2 py-0.5 pr-3 pl-0.5 text-sm font-bold text-white hover:bg-navy-line ${
          active ? "border-teal" : "border-navy-trace"
        }`}
      >
        <Avatar name={me.name} photoVersion={me.photoVersion} className="size-10 text-sm" />
        <span className="max-w-28 truncate">{first || "You"}</span>
        {me.factsToVerify ? (
          <span className="absolute -top-1 left-7 grid h-5 min-w-5 place-items-center rounded-full bg-[#F2B544] px-1 text-[11px] font-extrabold text-navy" aria-hidden>
            {me.factsToVerify > 99 ? "99+" : me.factsToVerify}
          </span>
        ) : null}
        <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <div id="nav-me" className="absolute right-0 z-30 mt-1 w-80 rounded-lg border border-navy-trace bg-navy-2 p-1.5 shadow-xl">
          <ul>
            {USER_MENU.map((item) => (
              <MenuLink
                key={item.href}
                item={item.href === "/profile" && me.factsToVerify ? { ...item, hint: `${item.hint}. ${me.factsToVerify} ${me.factsToVerify === 1 ? "fact" : "facts"} to verify` } : item}
                current={current}
                close={close}
              />
            ))}
          </ul>
          <div className="mt-1 border-t border-navy-line pt-1">
            <ThemeMenuItem />
          </div>
          <form action={lockAction} className="mt-1 border-t border-navy-line pt-1">
            <button title="Lock the vault now" type="submit" className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left hover:bg-navy-line">
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-navy-line" aria-hidden>
                <Lock className="size-[18px] text-[#E08A8A]" />
              </span>
              <span>
                <span className="block text-sm font-bold text-white">Lock</span>
                <span className="block text-xs text-on-brand-muted">Lock the vault now; it also locks itself after 30 minutes</span>
              </span>
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function subscribeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

/** The current theme, kept in step with <html data-theme>, and a function that flips it. */
function useTheme(): { dark: boolean; toggle: () => void } {
  const dark = useSyncExternalStore(
    subscribeTheme,
    () => document.documentElement.dataset.theme === "dark",
    () => false,
  );
  const toggle = useCallback(() => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    // Read by the root layout on the next request, so every page renders in the chosen theme.
    document.cookie = themeCookie(next);
    void rememberLookAction({ theme: next }).catch(() => undefined);
  }, [dark]);
  return { dark, toggle };
}

/** The light/dark switch inside the photo menu. The menu stays open so the change is visible at once. */
function ThemeMenuItem() {
  const { dark, toggle } = useTheme();
  const Icon = dark ? Sun : Moon;
  return (
    <button title={dark ? "Switch to light mode" : "Switch to dark mode"}
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left hover:bg-navy-line"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-navy-line text-teal" aria-hidden>
        <Icon className="size-[18px]" />
      </span>
      <span>
        <span className="block text-sm font-bold text-white">{dark ? "Light mode" : "Dark mode"}</span>
        <span className="block text-xs text-on-brand-muted">{dark ? "Dark mode is on. Switch to light" : "Light mode is on. Switch to dark"}</span>
      </span>
    </button>
  );
}

/** Icon-only header button: no border, a soft highlight on hover and keyboard focus. */
const headerIconClass =
  "grid size-10 place-items-center rounded-md text-white hover:bg-navy-line focus-visible:bg-navy-line focus-visible:outline-2 focus-visible:outline-teal";

/** Before unlock there is no photo menu, so the setup and unlock screens keep a bare theme icon. */
function ThemeIconButton() {
  const { dark, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      title={dark ? "Light mode" : "Dark mode"}
      className={headerIconClass}
    >
      {dark ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}
    </button>
  );
}

/** The navy brand bar. It stays navy in light and dark mode. */
export function AppHeader({ unlocked, lockAction, me }: { unlocked: boolean; lockAction: () => Promise<void>; me: HeaderMe | null }) {
  const pathname = usePathname();
  const current = activeHref(pathname);
  const [openLabel, setOpenLabel] = useState<string | null>(null);
  // A new page closes any open menu.
  useEffect(() => setOpenLabel(null), [pathname]);
  return (
    // No overflow clip on the header itself: it would cut off the nav menus, which drop below the bar.
    // The z-index lifts the open menus above page content that makes its own stacking context.
    <header className="relative z-40 border-b border-navy-line bg-navy text-white">
      <div className={`relative flex min-h-[76px] flex-wrap items-center gap-x-6 gap-y-2 py-2 ${PAGE_GUTTER}`}>
        {/* The version sits at the wordmark's bottom right, outside the home link so a click opens "What's new". */}
        <div className="flex items-end gap-1.5">
          <Link href="/" className="flex items-center gap-3 text-white">
            <HeaderMark size={40} />
            <span className="border-l-2 border-white pl-3 text-2xl leading-none font-extrabold tracking-tight">
              Callback<span className="text-teal">IQ</span>
            </span>
          </Link>
          <VersionBadge />
        </div>
        {unlocked ? (
          <>
            <nav aria-label="Main" className="flex flex-wrap items-center gap-0.5 lg:ml-auto">
              {NAV.map((entry) =>
                isGroup(entry) ? (
                  <NavMenu key={entry.label} group={entry} current={current} openLabel={openLabel} setOpenLabel={setOpenLabel} />
                ) : (
                  <Link
                    key={entry.href}
                    href={entry.href}
                    aria-current={entry.href === current ? "page" : undefined}
                    className={linkClass(entry.href === current)}
                  >
                    {entry.label}
                  </Link>
                ),
              )}
            </nav>
            <div className="ml-auto flex items-center gap-3 lg:ml-0">
              <BackgroundRuns />
              {/* Search (a labeled box on wide screens), Guide and Lock sit side by side; the theme switch lives in the photo menu. */}
              <div className="flex items-center gap-0.5">
                <SearchEverywhere />
                <Link href="/guide" aria-label="Guide" title="Guide" className={headerIconClass}>
                  <BookOpen className="size-5" aria-hidden />
                </Link>
                <form action={lockAction}>
                  <button type="submit" aria-label="Lock" title="Lock the vault" className={headerIconClass}>
                    <Lock className="size-5 text-[#E08A8A]" aria-hidden />
                  </button>
                </form>
              </div>
              <UserMenu
                me={me ?? { name: null, photoVersion: null, factsToVerify: 0 }}
                current={current}
                openLabel={openLabel}
                setOpenLabel={setOpenLabel}
                lockAction={lockAction}
              />
            </div>
          </>
        ) : (
          <div className="ml-auto">
            <ThemeIconButton />
          </div>
        )}
      </div>
    </header>
  );
}
