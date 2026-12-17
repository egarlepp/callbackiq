import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { lockAction } from "./actions";
import { AppHeader, type HeaderMe } from "@/components/app-header";
import { DebriefPrompt } from "@/components/debrief-prompt";
import { MainContainer } from "@/components/main-container";
import { PinnedTop } from "@/components/pinned-top";
import { appRuntime } from "@/lib/app/server";
import { factsToVerifyCount, getUserProfile } from "@/lib/services/user-profile";
import { BRAND_COOKIE, brandPresetCss, CARD_BARS_COOKIE, parseBrand, parseCardBars } from "@/lib/brand-colors";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "CallbackIQ",
  description: "Local, encrypted interview practice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const runtime = appRuntime();
  const unlocked = (await runtime.status()) === "unlocked";
  const jar = await cookies();
  let me: HeaderMe | null = null;
  if (unlocked) {
    const { db } = runtime.require().database;
    const profile = getUserProfile(db);
    me = { name: profile.name, photoVersion: profile.photoVersion, factsToVerify: factsToVerifyCount(db) };
  }
  // Rendered on the server from the cookie, so dark mode never flashes light.
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const brand = parseBrand(jar.get(BRAND_COOKIE)?.value);
  const cardBars = parseCardBars(jar.get(CARD_BARS_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} data-brand={brand} data-card-bars={cardBars} suppressHydrationWarning>
      <head>
        {/* Every color preset's variables, from src/lib/brand-colors.ts; <html data-brand> picks one. */}
        <style>{brandPresetCss()}</style>
      </head>
      <body className="min-h-screen bg-bg font-sans text-text antialiased" suppressHydrationWarning>
        <PinnedTop>
          <AppHeader unlocked={unlocked} lockAction={lockAction} me={me} />
        </PinnedTop>
        {unlocked ? <DebriefPrompt /> : null}
        <MainContainer>{children}</MainContainer>
      </body>
    </html>
  );
}
