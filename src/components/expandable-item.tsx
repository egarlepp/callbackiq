import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A headline that stays visible with its detail collapsed under it. Built on
 * <details>, so it opens and closes without client code. With no detail, the
 * headline shows on its own and nothing can be opened.
 */
export function ExpandableItem({
  title,
  titleClassName = "font-semibold text-ink",
  children,
}: {
  title: ReactNode;
  titleClassName?: string;
  children?: ReactNode;
}) {
  if (children === null || children === undefined || children === false || children === "") {
    return <div className={`pl-5 ${titleClassName}`}>{title}</div>;
  }
  return (
    <details className="group/item">
      <summary className={`flex cursor-pointer list-none items-start gap-1 [&::-webkit-details-marker]:hidden ${titleClassName}`}>
        <ChevronRight
          className="mt-0.5 size-4 shrink-0 text-muted transition-transform group-open/item:rotate-90"
          aria-hidden
        />
        <span className="min-w-0">{title}</span>
      </summary>
      <div className="mt-0.5 pl-5">{children}</div>
    </details>
  );
}
