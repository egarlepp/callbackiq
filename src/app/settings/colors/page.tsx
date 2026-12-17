import { Palette, PanelTop } from "lucide-react";
import { cookies } from "next/headers";
import { Card, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { BRAND_COOKIE, CARD_BARS_COOKIE, parseBrand, parseCardBars } from "@/lib/brand-colors";
import { SettingsShell } from "../settings-nav";
import { CardBarChoice, ColorPresets } from "./colors-form";

export const dynamic = "force-dynamic";

export default async function ColorsSettingsPage() {
  await requireUnlocked();
  const jar = await cookies();
  const brand = parseBrand(jar.get(BRAND_COOKIE)?.value);
  const cardBars = parseCardBars(jar.get(CARD_BARS_COOKIE)?.value);
  return (
    <>
      <PageHeader title="Colors" eyebrow="Settings">
        One theme color paints the header, the Home banner, the title bar of every card and the accent on icons and links,
        in light and dark mode. A pick shows at once and is kept in this browser.
      </PageHeader>
      <SettingsShell current="/settings/colors">
        <Card title="Theme color" icon={<Palette />}>
          <ColorPresets initial={brand} />
          <p className="mt-4 text-xs text-muted">
            Only dark colors are offered. The header and bars carry white text, light icons, accents and pills, which a
            light color would wash out. Icons, links and buttons take a matching accent (Navy, Charcoal and Graphite keep
            teal). Each color is checked for readable contrast in light and dark mode, and in dark mode the page itself
            takes on a dark shade of the same color.
          </p>
        </Card>
        <Card title="Card title bars" icon={<PanelTop />}>
          <CardBarChoice initial={cardBars} />
          <p className="mt-4 text-xs text-muted">
            Number tiles and cards inside other cards always keep a plain title, so busy pages don&apos;t turn into stripes.
          </p>
        </Card>
      </SettingsShell>
    </>
  );
}
