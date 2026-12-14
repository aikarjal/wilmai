import type { Metadata } from "next";
import { Footer, TopBar } from "../../../components/SiteChrome";
import { GITHUB_URL, githubStars } from "../../../lib/github-stars";

import { dictionaries, isLang, type Lang } from "../../../lib/i18n";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang: requested } = await params;
  const lang: Lang = isLang(requested) ? requested : "en";
  const { title, description } = copy[lang];
  return {
    title,
    description,
    alternates: { canonical: `/${lang}/proxy`, languages: { en: "/en/proxy", fi: "/fi/proxy", "x-default": "/en/proxy" } },
    openGraph: { title, description, url: `/${lang}/proxy` },
    twitter: { title, description }
  };
}

const copy = {
  en: {
    title: "Self-hosted Wilma proxy",
    description: "Most people can connect directly. If your school limits access from a network you use while travelling or running an agent, check which connections it permits.",
    back: "Back to WilmAI",
    setup: "When to use a proxy",
    policy: "Access rules vary by school. If you see login_blocked, stop retrying and check with the school. Use a private relay only where the school, network and agent provider allow it.",
    hosting: "Run your own relay",
    intro: "You’ll need a Linux server, a domain name and a separate token for each client. The guide covers UpCloud, other VPS providers and a server at home. You can give it to your agent.",
    install: "Open the UpCloud setup guide",
    clients: "Connect Home, the CLI or a managed agent",
    privacy: "What the operator can see",
    details: "The school connection stays encrypted. The relay handles its own access token and can see your IP address, the school hostname, timing and traffic volume. Choose an operator you trust. A hosted WilmAI service is planned but isn’t available yet."
  },
  fi: {
    title: "Oma Wilma-välityspalvelin",
    description: "Useimmat voivat käyttää Wilmaa suoraan. Jos yhteys ei onnistu matkalta tai tekoälyavustajan kautta, tarkista, millaiset yhteydet koulu sallii.",
    back: "Takaisin etusivulle",
    setup: "Milloin välityspalvelinta tarvitaan?",
    policy: "Käytännöt vaihtelevat kouluittain. Jos saat virheen login_blocked, lopeta kirjautumisyritykset ja kysy neuvoa koululta. Käytä välityspalvelinta vain, jos koulu, verkon ylläpitäjä ja avustajan palveluntarjoaja sallivat sen.",
    hosting: "Ota oma palvelin käyttöön",
    intro: "Tarvitset Linux-palvelimen, verkkotunnuksen ja jokaiselle sovellukselle oman käyttöavaimen. Englanninkielinen ohje kattaa UpCloudin, muut virtuaalipalvelimet ja kotipalvelimen. Voit antaa ohjeen avustajallesi.",
    install: "Avaa UpCloud-asennusohje",
    clients: "Yhdistä Home, komentorivi tai tekoälyavustaja",
    privacy: "Mitä ylläpitäjä näkee?",
    details: "Yhteys kouluun pysyy salattuna. Välityspalvelin käsittelee omaa käyttöavaintaan ja näkee IP-osoitteesi, koulun palvelimen nimen sekä liikenteen ajankohdan ja määrän. Valitse luotettava ylläpitäjä. WilmAI suunnittelee omaa välityspalvelua, mutta sitä ei vielä ole saatavilla."
  }
};

export default async function ProxyPage({ params }: Props) {
  const { lang: requested } = await params;
  const lang: Lang = isLang(requested) ? requested : "en";
  const t = copy[lang];
  const stars = await githubStars({ signal: AbortSignal.timeout(5000) }).catch(() => null);
  const docs = `${GITHUB_URL}/blob/main/apps/proxy`;
  return (
    <main>
      <TopBar lang={lang} stars={stars} section="/proxy" />
      <a className="home-back" href={`/${lang}`}>← {t.back}</a>
      <section className="privacy-head">
        <h1>{t.title}</h1>
        <p className="privacy-lead">{t.description}</p>
      </section>
      <section className="section privacy-section">
        <div className="section-head"><h2>{t.setup}</h2></div>
        <p>{t.policy}</p>
      </section>
      <section className="section privacy-section">
        <div className="section-head"><h2>{t.hosting}</h2></div>
        <p>{t.intro}</p>
        <p><a href={`${docs}/UPCLOUD.md`}>{t.install} →</a></p>
        <p><a href={`${docs}/README.md#set-up-once`}>{t.clients} →</a></p>
      </section>
      <section className="section privacy-section">
        <div className="section-head"><h2>{t.privacy}</h2></div>
        <p>{t.details}</p>
      </section>
      <Footer t={dictionaries[lang]} lang={lang} />
    </main>
  );
}
