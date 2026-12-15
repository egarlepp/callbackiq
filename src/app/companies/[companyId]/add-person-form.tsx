"use client";

import { UserPlus } from "lucide-react";
import { useState } from "react";
import { PersonFields } from "./person-fields";
import { SubmitButton } from "@/components/submit-button";
import { inputClass } from "@/components/ui";
import { similarPeople } from "@/lib/companies/match";

/** Adds a person to the company, pointing out someone already there under a similar name. */
export function AddPersonForm({
  action,
  people,
  rolesListId,
}: {
  action: (form: FormData) => Promise<void>;
  people: readonly { id: string; name: string }[];
  rolesListId: string;
}) {
  const [name, setName] = useState("");
  const lookAlikes = name.trim() ? similarPeople(name, people) : [];
  const same = lookAlikes.some((m) => m.level === "same");
  return (
    <form action={action} className="space-y-4">
      <PersonFields
        rolesListId={rolesListId}
        nameInput={<input name="name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} autoComplete="off" placeholder="Dana Okafor" />}
      />
      {lookAlikes.length ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="font-bold">{same ? "This person is already here:" : "Someone with a similar name is already here:"}</p>
          <ul className="mt-1 list-disc pl-5">
            {lookAlikes.map(({ item }) => (
              <li key={item.id}>
                <a href={`#person-${item.id}`} className="font-semibold text-accent-text underline">
                  {item.name}
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs">{same ? "Open them to edit instead." : "If it is the same person, open them and edit; if you add a duplicate, merge it from its card."}</p>
        </div>
      ) : null}
      <SubmitButton title="Add this person to the company's people" icon={<UserPlus />} pending="Adding…" disabled={same}>
        Add person
      </SubmitButton>
    </form>
  );
}
