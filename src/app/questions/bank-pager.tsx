import type { ComponentProps } from "react";
import { TablePager } from "@/components/table-pager";

/** The shared pager, with questions as the row noun. */
export function BankPager(props: Omit<ComponentProps<typeof TablePager>, "noun"> & { noun?: string }) {
  return <TablePager noun="questions" {...props} />;
}
