import { AudioLines, CalendarDays, DatabaseBackup, HardDrive, KeyRound, LockKeyhole, Palette, Ruler, SpellCheck, Timer } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

const SECTIONS = [
  {
    href: "/settings",
    label: "AI models and usage",
    icon: <KeyRound className="size-4" aria-hidden />,
  },
  {
    href: "/settings/speech",
    label: "Speech model",
    icon: <AudioLines className="size-4" aria-hidden />,
  },
  {
    href: "/settings/words",
    label: "Word fixes",
    icon: <SpellCheck className="size-4" aria-hidden />,
  },
  {
    href: "/settings/counted",
    label: "Words counted",
    icon: <Ruler className="size-4" aria-hidden />,
  },
  {
    href: "/settings/practice",
    label: "Practice timer",
    icon: <Timer className="size-4" aria-hidden />,
  },
  {
    href: "/settings/calendars",
    label: "Calendars",
    icon: <CalendarDays className="size-4" aria-hidden />,
  },
  {
    href: "/settings/colors",
    label: "Colors",
    icon: <Palette className="size-4" aria-hidden />,
  },
  {
    href: "/settings/passphrase",
    label: "Passphrase",
    icon: <LockKeyhole className="size-4" aria-hidden />,
  },
  {
    href: "/settings/backup",
    label: "Backup and export",
    icon: <DatabaseBackup className="size-4" aria-hidden />,
  },
  {
    href: "/settings/storage",
    label: "Storage",
    icon: <HardDrive className="size-4" aria-hidden />,
  },
] as const;

/** Settings layout: section list on the left, the section's content on the right. */
export function SettingsShell({
  current,
  children,
}: {
  current: (typeof SECTIONS)[number]["href"];
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <nav
        aria-label="Settings sections"
        className="flex w-full flex-col gap-0.5 rounded-xl border border-line bg-surface p-2.5 sm:w-60"
      >
        {SECTIONS.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            aria-current={s.href === current ? "page" : undefined}
            className={`flex min-h-11 items-center gap-2.5 rounded-md px-3.5 text-sm font-semibold ${
              s.href === current
                ? "bg-navy-2 text-white"
                : "text-text hover:bg-surface-2"
            }`}
          >
            {s.icon}
            {s.label}
          </Link>
        ))}
      </nav>
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        {children}
      </div>
    </div>
  );
}
