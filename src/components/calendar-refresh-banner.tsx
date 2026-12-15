import { Banner } from "./ui";

/** The result of a calendar refresh, read from the redirect's query string. */
export function RefreshBanner({ sp }: { sp: { refreshed?: string; failed?: string; changed?: string } }) {
  if (sp.refreshed === undefined) return null;
  const failed = Number(sp.failed ?? 0);
  const changed = Number(sp.changed ?? 0);
  const moved = changed ? ` ${changed} ${changed === 1 ? "interview" : "interviews"} changed in your calendar; look for the flags.` : "";
  return failed ? (
    <Banner tone="warn">
      {failed} {failed === 1 ? "calendar" : "calendars"} could not be read. See Settings, Calendars.{moved}
    </Banner>
  ) : (
    <Banner tone="ok">Calendars refreshed.{moved}</Banner>
  );
}
