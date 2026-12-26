import { gatherCopy } from "./i18n/gather";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, AudioLines, Glasses, MessageCircle, Mic } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Link as TextLink } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { chatGPTSignInPath, chatGPTSignOutPath, getChatGPTUser } from "./chatgpt-auth";
import Dashboard from "./components/dashboard";
import LanguageSwitch from "./components/language-switch";
import { PolicyLinks } from "./components/policy-page";
import SupportLinks from "./components/support-links";
import { PRODUCT_NAME, copy, localePath } from "./i18n/dashboard";
import { requestLocale } from "./i18n/request-locale";
import { langTag } from "@/lib/locale";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[]>> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const t = copy[await requestLocale(searchParams)].page;
  return { title: `${PRODUCT_NAME} — ${t.metaTitle}`, description: t.metaDescription };
}

export default async function Home({ searchParams }: Props) {
  // An explicit ?lang= wins, then the saved choice, then the browser's languages, then English.
  const locale = await requestLocale(searchParams);
  const t = copy[locale].page;
  const user = await getChatGPTUser();
  return (
    <div className="shell" lang={langTag(locale)}>
      <header className="site-header">
        <Link className="brand" href={localePath(locale)} aria-label={t.home}>
          {PRODUCT_NAME}
        </Link>
        <LanguageSwitch locale={locale} action="/" />
        {user && (
          <TextLink as="a" href={chatGPTSignOutPath(localePath(locale))} target="_top" size="sm" hasUnderline>
            {t.signOut}
          </TextLink>
        )}
      </header>
      <main id="main">
        {user ? (
          <>
            <p>
              <Link href={"/gather?lang=" + locale}>{gatherCopy[locale][0]}</Link>
            </p>
            <Dashboard displayName={user.displayName} locale={locale} />
          </>
        ) : (
          <>
            <section className="hero" aria-labelledby="hero-title">
              <div className="hero-copy">
                <p className="hero-kicker">{t.headerNote}</p>
                <h1 id="hero-title">
                  {t.titleLines[0]} <span>{t.titleLines[1]}</span>
                </h1>
                <p>{t.intro}</p>
                <Button
                  as="a"
                  href={"/gather?lang=" + locale}
                  variant="primary"
                  size="lg"
                  label={gatherCopy[locale][2]}
                />
                <Button
                  as="a"
                  href={chatGPTSignInPath(localePath(locale))}
                  target="_top"
                  variant="secondary"
                  size="lg"
                  label={t.signIn}
                  endContent={<ArrowUpRight size={20} aria-hidden="true" />}
                />
              </div>
              <div className="lens-demo">
                <div className="lens-art" aria-hidden="true" />
                <div className="demo-question">
                  <AudioLines size={22} aria-hidden="true" />
                  <p>{t.question}</p>
                </div>
                <div className="demo-answer">
                  <span aria-hidden="true" className="dot-symbol" />
                  <div>
                    <strong>ChatGPT Dot</strong>
                    <p lang="it">Grazie!</p>
                  </div>
                </div>
              </div>
            </section>
            <section className="onboarding" aria-labelledby="signin-title">
              <div>
                <h2 id="signin-title">{t.signInTitle}</h2>
                <p>{t.signInBody}</p>
                <p>{t.needs}</p>
              </div>
              <ol className="flow" aria-label={t.flowLabel}>
                {[Mic, MessageCircle, Glasses].map((Icon, i) => (
                  <li key={t.flow[i]}>
                    <Icon aria-hidden="true" strokeWidth={1.65} />
                    {t.flow[i]}
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
        <aside className="verification-note" aria-labelledby="preview-title">
          <strong id="preview-title">{t.previewTitle}</strong>
          <p>{t.previewBody}</p>
        </aside>
      </main>
      <footer className="site-footer">
        <Text type="supporting" color="secondary">
          {PRODUCT_NAME}
        </Text>
        <Text type="supporting" color="secondary">
          {t.footer}
        </Text>
        <PolicyLinks locale={locale} />
        <SupportLinks t={t} />
      </footer>
    </div>
  );
}
