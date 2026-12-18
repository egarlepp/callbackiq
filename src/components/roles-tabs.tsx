import { ListChecks, Tags, Users } from "lucide-react";
import Link from "next/link";

/** The views under Roles: the roles you apply for, the categories questions are tagged with, and what each kind of round needs. */
type RolesTab = "roles" | "categories" | "rounds";

export function RolesTabs({ active }: { active: RolesTab }) {
  const tab = (
    key: RolesTab,
    href: string,
    label: string,
    icon: React.ReactNode,
    title: string,
  ) => (
    <Link
      href={href}
      title={title}
      aria-current={active === key ? "page" : undefined}
      className={`inline-flex items-center gap-2 border-b-2 px-3 pb-2 text-sm font-bold [&_svg]:size-4 ${active === key ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
    >
      {icon}
      {label}
    </Link>
  );
  return (
    <nav
      aria-label="Roles and categories"
      className="mb-5 flex gap-2 border-b border-line"
    >
      {tab(
        "roles",
        "/roles",
        "Roles",
        <Users aria-hidden />,
        "The roles you apply for: their categories, coverage and cheat sheet structure",
      )}
      {tab(
        "categories",
        "/questions/categories",
        "Categories",
        <Tags aria-hidden />,
        "Your list of question categories, and which roles each belongs to",
      )}
      {tab(
        "rounds",
        "/roles/rounds",
        "Rounds",
        <ListChecks aria-hidden />,
        "What each kind of interview round needs from you: how it works, what they judge, what to bring and the prep",
      )}
    </nav>
  );
}
