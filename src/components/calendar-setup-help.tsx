import { CircleAlert, KeyRound } from "lucide-react";
import type { ReactNode } from "react";

/*
 * How to get a calendar's private feed link. Kept in one place so Settings,
 * the calendar invites page and docs/GUIDE.md say the same thing. Menu names
 * checked against Google's and Microsoft's help pages in December 2026:
 * support.google.com/calendar/answer/37648 and
 * support.microsoft.com "Share your calendar in Outlook on the web".
 */

function Steps({ children }: { children: ReactNode }) {
  return <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">{children}</ol>;
}

const b = (text: string) => <strong className="font-bold text-ink">{text}</strong>;

export function CalendarSetupHelp() {
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5">
          <h3 className="text-base font-bold text-ink">Google Calendar</h3>
          <Steps>
            <li>Open Google Calendar on a computer. The phone app does not have this setting.</li>
            <li>At the top right, click the gear icon, then {b("Settings")}.</li>
            <li>On the left, under {b("Settings for my calendars")}, click the calendar your interview invites land in.</li>
            <li>Click {b("Integrate calendar")}.</li>
            <li>Under {b("Secret address in iCal format")}, copy the link. It ends in {b("basic.ics")}.</li>
            <li>Paste it below, give it a name such as Gmail, and click {b("Connect calendar")}.</li>
          </Steps>
          <p className="mt-3 text-[13px] text-muted">
            Use the <em>secret</em> address, not the public one. On a work or school Google account, if the secret address is not there, your administrator has turned it off.
          </p>
        </section>
        <section className="rounded-xl border border-line bg-surface p-5">
          <h3 className="text-base font-bold text-ink">Outlook (Outlook.com or Microsoft 365)</h3>
          <Steps>
            <li>Open Outlook on the web (outlook.com, or outlook.office.com for a work account) and go to Calendar.</li>
            <li>Click the gear icon for {b("Settings")}, then {b("Calendar")}, then {b("Shared calendars")}.</li>
            <li>Under {b("Publish a calendar")}, pick your calendar and choose {b("Can view all details")}.</li>
            <li>Click {b("Publish")}. Two links appear: copy the {b("ICS")} link, not the HTML one.</li>
            <li>Paste it below, give it a name such as Outlook, and click {b("Connect calendar")}.</li>
          </Steps>
          <p className="mt-3 text-[13px] text-muted">
            Use Outlook on the web for this even if you normally use the Outlook app; it is the same calendar. In the older Outlook on the web the same setting is under Shared calendars,{" "}
            {b("Calendar publishing")}.
          </p>
        </section>
      </div>
      <section className="rounded-xl border border-line bg-surface-2 p-5 text-sm">
        <h3 className="flex items-center gap-2 text-base font-bold text-ink">
          <CircleAlert className="size-4 text-accent-text" aria-hidden />
          Good to know
        </h3>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          <li>
            {b("Changes can lag.")} Google and Microsoft update these links on their own schedule, so a just-booked or moved interview can take a while, sometimes hours, to show up. Add it
            by hand on the job page if you can&apos;t wait.
          </li>
          <li>
            {b("“Can view when I'm busy” is not enough.")} Availability-only (or titles-only) publishing hides the details CallbackIQ needs to spot interviews, suggest the job and fill
            in interviewers. Pick {b("Can view all details")}.
          </li>
          <li>
            {b("Work accounts may block publishing.")} If Outlook only offers busy times, or no Publish option at all, your organization limits it. Use a personal Outlook.com or Gmail
            calendar for interview invites, or ask IT.
          </li>
          <li>
            {b("Outlook links may not list people.")} Microsoft&apos;s published links currently leave out who is invited, so type interviewers in yourself for Outlook
            events. Google links include them.
          </li>
          <li>
            {b("Read-only.")} CallbackIQ only reads the calendar. It cannot add or change events.
          </li>
        </ul>
      </section>
      <section className="rounded-xl border border-navy-line bg-navy-2 p-5 text-sm text-[#C9D6E3]">
        <h3 className="flex items-center gap-2 text-base font-bold text-white">
          <KeyRound className="size-4 text-teal" aria-hidden />
          The link works like a password
        </h3>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          <li>Anyone who has it can read that whole calendar. CallbackIQ stores it encrypted in your vault and only ever sends it to Google or Microsoft, from this computer.</li>
          <li>
            <strong className="font-bold text-white">If it leaks, reset it.</strong> Google: same <strong className="font-bold text-white">Integrate calendar</strong> page, click <strong className="font-bold text-white">Reset</strong> next to the secret address. Outlook: <strong className="font-bold text-white">Unpublish</strong>, then publish again
            for a new link. Then remove the calendar here and connect it with the new link.
          </li>
          <li>Events are read when you unlock and when you click Refresh. Only events you assign to a job are kept; nothing from your calendar is sent to Claude.</li>
        </ul>
      </section>
    </div>
  );
}
