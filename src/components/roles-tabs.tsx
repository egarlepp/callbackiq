import { Tags, Users } from "lucide-react";
import Link from "next/link";

/** The two views of roles and categories: the roles you apply for, and the categories questions are tagged with. */
export function RolesTabs({ active }: { active: "roles" | "categories" }) {
  const tab = (key: "roles" | "categories", href: string, label: string, icon: React.ReactNode, title: string) => (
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
    <nav aria-label="Roles and categories" className="mb-5 flex gap-2 border-b border-line">
      {tab("roles", "/roles", "Roles", <Users aria-hidden />, "The roles you apply for: their categories, coverage and cheat sheet structure")}
      {tab("categories", "/questions/categories", "Categories", <Tags aria-hidden />, "Your list of question categories, and which roles each belongs to")}
    </nav>
  );
}
