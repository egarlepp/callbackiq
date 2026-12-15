import { redirect } from "next/navigation";

/** "Company research" is now part of Companies; old links land there. */
export default function ResearchRedirect(): never {
  redirect("/companies");
}
