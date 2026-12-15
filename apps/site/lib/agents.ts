import type { Lang } from "./i18n";

/*
 * Setup guides per assistant, shown in the home-page picker. When an
 * assistant becomes available in Finland, take it out of the "Coming later"
 * line (quickstart.comingLater in i18n.tsx) and add its guide here.
 */

export const agentIds = ["claude", "chatgpt", "grok", "muse", "openclaw", "codex", "cli", "mcp"] as const;
export type AgentId = (typeof agentIds)[number];

/**
 * - message: text the parent sends to their assistant (light, chat-style).
 * - command: something typed into a terminal or Claude Code (dark).
 */
export type Action =
  | { kind: "download"; href: string; label: string }
  | { kind: "message"; text: string }
  | { kind: "command"; text: string }
  | { kind: "link"; href: string; label: string };

export interface SetupStep {
  title: string;
  body?: string;
  action?: Action;
}

/** Another way to set it up, for people at home in a terminal (shown folded). */
export interface SetupVariant {
  title: string;
  body?: string;
  action: Action;
}

export interface AgentGuide extends SetupGuide {
  /** Optional ways to connect the same assistant, each with a shareable link. */
  modes?: { defaultLabel: string; alternatives: (SetupGuide & { id: string; label: string })[] };
  name: string;
  /** Short line under the name in the picker. */
  tagline: string;
  /** Only for assistants with a caveat, e.g. "Business plans only". Fully available ones have none. */
  status?: string;
}

export interface SetupGuide {
  /** One or two sentences at the top of the guide. */
  summary: string;
  /** The main way to set it up. */
  steps: SetupStep[];
  /** Another way to set it up from a terminal, folded under the guide. */
  others?: SetupVariant[];
  notes?: string[];
}

export interface Agent {
  id: AgentId;
  /**
   * Small logo next to the name, from public/logos: the assistants' own logos
   * (SVGs via Lobe Icons; OpenClaw's flattened to one red). The MCP logo is
   * from modelcontextprotocol/modelcontextprotocol/docs/logo/light.svg.
   */
  logo: string;
  /** Short name in the hero's "Works with" row; the row shows the agents that have one. */
  brand?: string;
  guide: Record<Lang, AgentGuide>;
}

const MCPB_DOWNLOAD = "/get/claude";
const wilmaServer = { command: "npx", args: ["-y", "@wilm-ai/wilma-cli@2", "mcp"] };
const MCP_COMMAND = [wilmaServer.command, ...wilmaServer.args].join(" ");
const MCP_CONFIG = JSON.stringify({ mcpServers: { wilma: wilmaServer } }, null, 2);
const CLAUDE_CODE_COMMAND = `claude mcp add --scope user wilma -- ${MCP_COMMAND}`;
const MARKETPLACE = "aikarjal/wilmai";
const CLAUDE_ADD = `/plugin marketplace add ${MARKETPLACE}`;
const CLAUDE_INSTALL = "/plugin install wilma@wilmai";
const CODEX_COMMANDS = "codex plugin marketplace add aikarjal/wilmai\ncodex plugin add wilma@wilmai";
const REPO = "https://github.com/aikarjal/wilmai";

const firstAsk = {
  en: "For example: “What do the kids have at school tomorrow?” The first time, you log in to Wilma in your browser.",
  fi: "Esimerkiksi: ”Mitä lapsilla on huomenna koulussa?” Ensimmäisellä kerralla kirjaudut Wilmaan selaimessa."
};

// A message the parent pastes into ChatGPT; ChatGPT does the installing.
const chatgptMessage = {
  en: `Please install WilmAI so you can read my kids' school information from Wilma.
Add the plugin marketplace aikarjal/wilmai and install the wilma plugin from it, together with anything it needs to run on this computer.
Tell me when it's ready.`,
  fi: `Asenna WilmAI, jotta voit lukea lasteni koulutiedot Wilmasta.
Lisää plugin marketplace aikarjal/wilmai ja asenna sieltä wilma-plugin sekä kaikki, mitä se tarvitsee toimiakseen tällä koneella.
Kerro, kun se on valmis.`
};

const grokMessage = {
  en: `Please set up WilmAI so you can read my kids' school information from Wilma.
1. Install the CLI: npm install -g @wilm-ai/wilma-cli
2. Add the Wilma skill from ${REPO} (skills/wilma).
3. Log me in with: wilma login
   If you run on my computer, it opens a login page in my browser.
   If you run on your own cloud computer, ask me which city my kids' school is in, find our Wilma with "wilma find-school <city>" and let me pick it. Then ask me to add WILMA_USERNAME and WILMA_PASSWORD to your secret settings, and set WILMA_TENANT to the Wilma I picked.
Never ask me to type my Wilma password into this chat.`,
  fi: `Ota WilmAI käyttöön, jotta voit lukea lasteni koulutiedot Wilmasta.
1. Asenna CLI: npm install -g @wilm-ai/wilma-cli
2. Lisää Wilma-taito osoitteesta ${REPO} (skills/wilma).
3. Kirjaa minut sisään komennolla: wilma login
   Jos toimit minun koneellani, se avaa kirjautumissivun selaimeeni.
   Jos toimit omalla pilvikoneellasi, kysy missä kaupungissa lasteni koulu on, etsi Wilmamme komennolla "wilma find-school <kaupunki>" ja anna minun valita se. Pyydä sitten minua lisäämään WILMA_USERNAME ja WILMA_PASSWORD salaisuusasetuksiisi, ja aseta WILMA_TENANT valitsemaani Wilmaan.
Älä koskaan pyydä minua kirjoittamaan Wilma-salasanaani tähän keskusteluun.`
};

const openclawMessage = {
  en: `Please set up WilmAI so you can read my kids' school information from Wilma.
1. Install the CLI: npm install -g @wilm-ai/wilma-cli
2. Install the wilma skill: clawhub install wilma
3. Log me in with: wilma login (it opens a login page in my browser)
Never ask me to type my Wilma password into this chat.`,
  fi: `Ota WilmAI käyttöön, jotta voit lukea lasteni koulutiedot Wilmasta.
1. Asenna CLI: npm install -g @wilm-ai/wilma-cli
2. Asenna wilma-taito: clawhub install wilma
3. Kirjaa minut sisään komennolla: wilma login (se avaa kirjautumissivun selaimeeni)
Älä koskaan pyydä minua kirjoittamaan Wilma-salasanaani tähän keskusteluun.`
};

// Meta Muse keeps logins in its vault: the Wilma login goes there before signing in, never into the chat.
const museMessage = {
  en: `Please set up WilmAI so you can read my kids' school information from Wilma.
1. Install the CLI: npm install -g @wilm-ai/wilma-cli
2. Add the Wilma skill from ${REPO} (skills/wilma).
3. Ask me which city my kids' school is in, find our Wilma with "wilma find-school <city>" and let me pick it.
4. Before logging in, ask me to save my Wilma username and password in your vault. Then log me in with them: WILMA_TENANT is the Wilma I picked, WILMA_USERNAME and WILMA_PASSWORD come from the vault.
Never ask me to type my Wilma password into this chat.`,
  fi: `Ota WilmAI käyttöön, jotta voit lukea lasteni koulutiedot Wilmasta.
1. Asenna CLI: npm install -g @wilm-ai/wilma-cli
2. Lisää Wilma-taito osoitteesta ${REPO} (skills/wilma).
3. Kysy, missä kaupungissa lasteni koulu on, etsi Wilmamme komennolla "wilma find-school <kaupunki>" ja anna minun valita se.
4. Ennen kirjautumista pyydä minua tallentamaan Wilma-käyttäjätunnukseni ja salasanani holviisi (vault). Kirjaa minut sitten sisään niillä: WILMA_TENANT on valitsemani Wilma, WILMA_USERNAME ja WILMA_PASSWORD tulevat holvista.
Älä koskaan pyydä minua kirjoittamaan Wilma-salasanaani tähän keskusteluun.`
};

// The second OpenClaw message: the daily briefing (the wilma-triage skill).
const triageMessage = {
  en: `Please install the wilma-triage skill: clawhub install wilma-triage
Then run it every weekday at 7:00: send me a school briefing for all my kids here, and add new exams and school events to my calendar.
Ask me which calendar to use, and remember what I tell you to report or skip.`,
  fi: `Asenna wilma-triage-taito: clawhub install wilma-triage
Aja se sitten joka arkiaamu klo 7: lähetä minulle tänne koulukooste kaikista lapsistani ja lisää uudet kokeet ja koulun tapahtumat kalenteriini.
Kysy, mitä kalenteria käytetään, ja muista, mitä pyydän raportoimaan tai jättämään pois.`
};

// Where it works. The FAQ explains why not on the web or phone.
const whereNote = {
  claude: {
    en: "Works in the Claude app on your computer, not on the web or in the phone app.",
    fi: "Toimii tietokoneesi Claude-sovelluksessa, ei selaimessa eikä puhelinsovelluksessa."
  },
  chatgpt: {
    en: "Works in Work mode of the ChatGPT app on your computer: not in Chat, on the web or in the phone app.",
    fi: "Toimii tietokoneesi ChatGPT-sovelluksen Work-tilassa: ei Chat-tilassa, selaimessa eikä puhelinsovelluksessa."
  }
};

// Where the login is kept, for the desktop apps (the FAQ below has the keychain option).
const loginNote = {
  en: "Your Wilma login stays on this computer, in a file only your account can read. To keep the password in your computer's keychain instead, see “Where does my Wilma login live?” in the FAQ below.",
  fi: "Wilma-tunnuksesi pysyvät tällä koneella tiedostossa, jota vain käyttäjätilisi voi lukea. Jos haluat salasanan mieluummin tietokoneesi avainnippuun, katso alta UKK:sta ”Missä Wilma-tunnukseni säilyvät?”."
};

// The opt-in keychain (wilma-cli 2.5+), folded under the terminal guides.
function keychainOption(command: string): Record<Lang, SetupVariant> {
  return {
    en: {
      title: "Keep the password in the keychain?",
      body: "WilmAI keeps your Wilma login in a file only your account can read. To keep the password in your computer's keychain instead (the macOS Keychain, Windows Credential Manager or a Linux desktop's keyring), run this once: the login moves there without logging in again. On a server, or a computer that runs agents when nobody is logged in (a Mac too), keep the file: a locked keychain would stop them.",
      action: { kind: "command", text: command }
    },
    fi: {
      title: "Salasana avainnippuun?",
      body: "WilmAI pitää Wilma-tunnuksesi tiedostossa, jota vain käyttäjätilisi voi lukea. Jos haluat salasanan mieluummin tietokoneesi avainnippuun (macOS:n Avainnippu, Windowsin Tunnistetietojen hallinta tai Linux-työpöydän avainnippu), aja tämä kerran: tunnukset siirtyvät sinne ilman uutta kirjautumista. Palvelimella tai koneella, jolla agentit toimivat kenenkään olematta kirjautuneena (myös Macilla), pidä tiedosto: lukittu avainnippu pysäyttäisi ne.",
      action: { kind: "command", text: command }
    }
  };
}
const NPX_KEYCHAIN = "npx -y @wilm-ai/wilma-cli@2 config secrets auto";

export const agents: Agent[] = [
  {
    id: "claude",
    logo: "/logos/claude.svg",
    brand: "Claude",
    guide: {
      en: {
        name: "Claude",
        tagline: "Chat, Cowork & Code",
        modes: {
          defaultLabel: "Desktop chat",
          alternatives: [
            {
              id: "cowork",
              label: "Cowork",
              summary: "Try the experimental Cowork setup for family briefings. Run the session on your computer with Node.js 20.18.1 or newer.",
              steps: [
                {
                  title: "Add the WilmAI marketplace from GitHub",
                  body: "In Claude Desktop, open Plugins and choose Add → Add marketplace. Select the repository option and paste this name.",
                  action: { kind: "command", text: MARKETPLACE }
                },
                { title: "Install the wilma plugin", body: "Open the wilmai marketplace, select wilma and click Install." },
                { title: "Start a local Cowork session", body: firstAsk.en }
              ],
              notes: ["For regular chat, use the Claude Desktop extension."]
            },
            {
              id: "claude-code",
              label: "Claude Code",
              summary: "The plugin includes the Wilma tools and two skills for school questions and daily briefings. You'll need Node.js 20.18.1 or newer.",
              steps: [
                {
                  title: "Add the WilmAI marketplace in Claude Code",
                  action: { kind: "command", text: CLAUDE_ADD }
                },
                {
                  title: "Install the plugin and restart Claude Code",
                  action: { kind: "command", text: CLAUDE_INSTALL }
                },
                { title: "Ask Claude about school", body: firstAsk.en }
              ],
              others: [
                {
                  title: "Only need the MCP server?",
                  body: "Run this in your terminal instead of installing the plugin. It adds Wilma to every project.",
                  action: { kind: "command", text: CLAUDE_CODE_COMMAND }
                },
                keychainOption(NPX_KEYCHAIN).en
              ]
            }
          ]
        },
        summary: "For everyday questions, install the extension in Claude Desktop on Mac or Windows.",
        steps: [
          {
            title: "Download WilmAI for Claude",
            action: { kind: "download", href: MCPB_DOWNLOAD, label: "Download Claude extension" }
          },
          { title: "Open the file", body: "Claude asks whether to install WilmAI. Click Install." },
          { title: "Ask Claude about school", body: firstAsk.en }
        ],
        notes: [whereNote.claude.en, loginNote.en]
      },
      fi: {
        name: "Claude",
        tagline: "Chat, Cowork ja Code",
        modes: {
          defaultLabel: "Chat",
          alternatives: [
            {
              id: "cowork",
              label: "Cowork",
              summary: "Kokeile perheen koulukoostetta Coworkissa. Ohje on kokeellinen ja edellyttää omalla koneellasi toimivaa Cowork-istuntoa sekä Node.js:n versiota 20.18.1 tai uudempaa.",
              steps: [
                {
                  title: "Lisää WilmAI:n lisäosavalikoima GitHubista",
                  body: "Avaa Claude Desktopissa Plugins ja valitse Add → Add marketplace. Valitse GitHub-vaihtoehto ja liitä alla oleva nimi.",
                  action: { kind: "command", text: MARKETPLACE }
                },
                { title: "Asenna wilma-lisäosa", body: "Avaa wilmai-valikoima, valitse wilma ja paina Install." },
                { title: "Aloita paikallinen Cowork-istunto", body: firstAsk.fi }
              ],
              notes: ["Tavalliseen keskusteluun sopii Claude Desktopin laajennus."]
            },
            {
              id: "claude-code",
              label: "Claude Code",
              summary: "Lisäosa sisältää Wilma-työkalut sekä kaksi taitoa koulukysymyksiä ja päivittäisiä koosteita varten. Tarvitset Node.js:n version 20.18.1 tai uudemman.",
              steps: [
                {
                  title: "Lisää WilmAI:n lisäosavalikoima Claude Codessa",
                  action: { kind: "command", text: CLAUDE_ADD }
                },
                {
                  title: "Asenna lisäosa ja käynnistä Claude Code uudelleen",
                  action: { kind: "command", text: CLAUDE_INSTALL }
                },
                { title: "Kysy Claudelta koulusta", body: firstAsk.fi }
              ],
              others: [
                {
                  title: "Tarvitsetko vain MCP-palvelimen?",
                  body: "Voit asentaa pelkät Wilma-työkalut kaikkiin projekteihin ajamalla tämän komennon terminaalissa.",
                  action: { kind: "command", text: CLAUDE_CODE_COMMAND }
                },
                keychainOption(NPX_KEYCHAIN).fi
              ]
            }
          ]
        },
        summary: "Kun haluat kysyä koulukuulumisia tavallisessa keskustelussa, asenna Claude Desktopin laajennus Macille tai Windowsille.",
        steps: [
          {
            title: "Lataa WilmAI tietokoneellesi",
            action: { kind: "download", href: MCPB_DOWNLOAD, label: "Lataa Claude-laajennus" }
          },
          { title: "Avaa tiedosto", body: "Claude kysyy, asennetaanko WilmAI. Valitse Install." },
          { title: "Kysy Claudelta koulusta", body: firstAsk.fi }
        ],
        notes: [whereNote.claude.fi, loginNote.fi]
      }
    }
  },
  {
    id: "chatgpt",
    logo: "/logos/openai.svg",
    brand: "ChatGPT",
    guide: {
      en: {
        name: "ChatGPT",
        tagline: "Work mode plugin",
        summary: "On Mac or Windows, send one message in Work mode to install the WilmAI plugin.",
        steps: [
          {
            title: "Send this message in Work mode",
            body: "In the ChatGPT app on your computer, pick Work at the top of the window (not Chat), then send:",
            action: { kind: "message", text: chatgptMessage.en }
          },
          { title: "Allow the installation", body: "ChatGPT asks first. Allow it." },
          { title: "Ask about school in Work", body: firstAsk.en }
        ],
        notes: [whereNote.chatgpt.en, loginNote.en]
      },
      fi: {
        name: "ChatGPT",
        tagline: "Work-tilan lisäosa",
        summary: "Asenna WilmAI-lisäosa Macilla tai Windowsilla lähettämällä yksi viesti Work-tilassa.",
        steps: [
          {
            title: "Lähetä tämä viesti Work-tilassa",
            body: "Valitse tietokoneesi ChatGPT-sovelluksen yläreunasta Work (ei Chat) ja lähetä:",
            action: { kind: "message", text: chatgptMessage.fi }
          },
          { title: "Salli asennus", body: "ChatGPT kysyy ensin. Salli se." },
          { title: "Kysy koulusta Work-tilassa", body: firstAsk.fi }
        ],
        notes: [whereNote.chatgpt.fi, loginNote.fi]
      }
    }
  },
  {
    id: "grok",
    logo: "/logos/grok.svg",
    brand: "Grok",
    guide: {
      en: {
        name: "Grok Bot",
        tagline: "Send one message",
        summary: "Grok Bot installs WilmAI itself. Send it one message and log in when it asks.",
        steps: [
          { title: "Send this to your bot", action: { kind: "message", text: grokMessage.en } },
          {
            title: "Log in to Wilma",
            body: "The bot shows you how. Never type your Wilma password into the chat."
          },
          {
            title: "Ask about school",
            body: "Try: “Every weekday at 7, send me a school briefing for both kids.”"
          }
        ],
        notes: [
          "If the bot runs on your own computer, WilmAI keeps the login in its own file, readable only by your account. Keep it that way, a Mac too: don't move it to the keychain there. A keychain can be locked when nobody is logged in, and the briefings would stop."
        ]
      },
      fi: {
        name: "Grok Bot",
        tagline: "Lähetä yksi viesti",
        summary: "Grok Bot asentaa WilmAI:n itse. Lähetä sille yksi viesti ja kirjaudu, kun se pyytää.",
        steps: [
          { title: "Lähetä tämä botillesi", action: { kind: "message", text: grokMessage.fi } },
          {
            title: "Kirjaudu Wilmaan",
            body: "Botti neuvoo, miten. Älä koskaan kirjoita Wilma-salasanaasi keskusteluun."
          },
          {
            title: "Kysy koulusta",
            body: "Kokeile: ”Lähetä minulle joka arkiaamu klo 7 kooste molempien lasten koulupäivästä.”"
          }
        ],
        notes: [
          "Jos botti toimii omalla koneellasi, WilmAI pitää kirjautumisen omassa tiedostossaan, jota vain käyttäjätilisi voi lukea. Pidä se niin, myös Macilla: älä siirrä sitä siellä avainnippuun. Avainnippu voi olla lukittu, kun kukaan ei ole kirjautuneena, ja koosteet pysähtyisivät."
        ]
      }
    }
  },
  {
    // Tried by Antti in the US (October 2026): pointed at wilm.ai, Muse installed the CLI and started using it.
    id: "muse",
    logo: "/logos/meta.svg",
    brand: "Meta Muse",
    guide: {
      en: {
        name: "Meta Muse",
        tagline: "Send one message",
        status: "Not in Finland yet",
        summary: "Muse installs WilmAI itself, on its own cloud computer or with Muse for Mac on yours. Send it one message, then save your Wilma login in Muse's vault when it asks.",
        steps: [
          { title: "Send this to Muse", action: { kind: "message", text: museMessage.en } },
          {
            title: "Save your Wilma login in the vault",
            body: "Before it logs in, Muse asks you to save your Wilma username and password in its vault. They're kept securely there, and you never type them into the chat."
          },
          {
            title: "Ask about school",
            body: "Try: “What do the kids have at school tomorrow?”"
          }
        ]
      },
      fi: {
        name: "Meta Muse",
        tagline: "Lähetä yksi viesti",
        status: "Ei vielä Suomessa",
        summary: "Muse asentaa WilmAI:n itse, omalle pilvikoneelleen tai Muse for Macilla sinun koneellesi. Lähetä sille yksi viesti ja tallenna Wilma-tunnuksesi Musen holviin, kun se pyytää.",
        steps: [
          { title: "Lähetä tämä Muselle", action: { kind: "message", text: museMessage.fi } },
          {
            title: "Tallenna Wilma-tunnuksesi holviin",
            body: "Ennen kirjautumista Muse pyytää sinua tallentamaan Wilma-käyttäjätunnuksesi ja salasanasi holviinsa (vault). Siellä ne ovat turvassa, eikä niitä kirjoiteta keskusteluun."
          },
          {
            title: "Kysy koulusta",
            body: "Kokeile: ”Mitä lapsilla on huomenna koulussa?”"
          }
        ]
      }
    }
  },
  {
    id: "openclaw",
    logo: "/logos/openclaw.svg",
    brand: "OpenClaw",
    guide: {
      en: {
        name: "OpenClaw",
        tagline: "Daily briefings",
        summary: "OpenClaw installs WilmAI itself. One message sets it up, a second one starts a daily school briefing.",
        steps: [
          { title: "Send this to OpenClaw", action: { kind: "message", text: openclawMessage.en } },
          {
            title: "Start the daily briefing",
            body: "Then send this. OpenClaw asks which calendar to use, and from then on you get a briefing every school morning.",
            action: { kind: "message", text: triageMessage.en }
          },
          {
            title: "Tell it what matters",
            body: "Reply to a briefing with what to skip or always mention. It remembers."
          }
        ],
        notes: [
          "The skills on ClawHub: https://clawhub.ai/aikarjal/skills/wilma and https://clawhub.ai/aikarjal/skills/wilma-triage",
          "WilmAI keeps the login in its own file, readable only by your account. Keep it that way on the computer OpenClaw runs on, a Mac too: don't move it to the keychain there. A keychain can be locked when nobody is logged in, and the morning briefing would stop."
        ],
        others: [
          {
            title: "Prefer the terminal?",
            body: "Run these yourself:",
            action: { kind: "command", text: "npm install -g @wilm-ai/wilma-cli\nwilma login\nclawhub install wilma" }
          }
        ]
      },
      fi: {
        name: "OpenClaw",
        tagline: "Päivittäiset koosteet",
        summary: "OpenClaw asentaa WilmAI:n itse. Yksi viesti ottaa sen käyttöön, toinen aloittaa päivittäisen koulukoosteen.",
        steps: [
          { title: "Lähetä tämä OpenClaw'lle", action: { kind: "message", text: openclawMessage.fi } },
          {
            title: "Aloita päivittäinen kooste",
            body: "Lähetä sitten tämä. OpenClaw kysyy, mitä kalenteria käytetään, ja sen jälkeen saat koosteen joka kouluaamu.",
            action: { kind: "message", text: triageMessage.fi }
          },
          {
            title: "Kerro, mikä on tärkeää",
            body: "Vastaa koosteeseen, mitä jättää pois tai mainita aina. Se muistaa sen."
          }
        ],
        notes: [
          "Taidot ClawHubissa: https://clawhub.ai/aikarjal/skills/wilma ja https://clawhub.ai/aikarjal/skills/wilma-triage",
          "WilmAI pitää kirjautumisen omassa tiedostossaan, jota vain käyttäjätilisi voi lukea. Pidä se niin koneella, jolla OpenClaw toimii, myös Macilla: älä siirrä sitä siellä avainnippuun. Avainnippu voi olla lukittu, kun kukaan ei ole kirjautuneena, ja aamukooste pysähtyisi."
        ],
        others: [
          {
            title: "Terminaali tuntuu omimmalta?",
            body: "Aja nämä itse:",
            action: { kind: "command", text: "npm install -g @wilm-ai/wilma-cli\nwilma login\nclawhub install wilma" }
          }
        ]
      }
    }
  },
  {
    id: "codex",
    logo: "/logos/codex.svg",
    guide: {
      en: {
        name: "Codex",
        tagline: "Two commands",
        summary: "Add the WilmAI plugin to Codex: the Wilma tools plus the wilma and wilma-triage skills.",
        steps: [
          {
            title: "Run these in a terminal",
            body: "Needs Node.js 20 or newer.",
            action: { kind: "command", text: CODEX_COMMANDS }
          },
          { title: "Ask Codex about school", body: firstAsk.en }
        ],
        others: [keychainOption(NPX_KEYCHAIN).en]
      },
      fi: {
        name: "Codex",
        tagline: "Kaksi komentoa",
        summary: "Lisää WilmAI-lisäosa Codexiin: Wilma-työkalut sekä wilma- ja wilma-triage-taidot.",
        steps: [
          {
            title: "Aja nämä terminaalissa",
            body: "Vaatii Node.js:n version 20 tai uudemman.",
            action: { kind: "command", text: CODEX_COMMANDS }
          },
          { title: "Kysy Codexilta koulusta", body: firstAsk.fi }
        ],
        others: [keychainOption(NPX_KEYCHAIN).fi]
      }
    }
  },
  {
    id: "cli",
    logo: "/logos/terminal.svg",
    guide: {
      en: {
        name: "Terminal",
        tagline: "No assistant needed",
        summary: "Prefer the command line? The wilma CLI shows the same information in your terminal, and gives scripts and agents JSON.",
        steps: [
          {
            title: "Install",
            body: "Needs Node.js 20 or newer.",
            action: { kind: "command", text: "npm install -g @wilm-ai/wilma-cli" }
          },
          {
            title: "Log in",
            body: "Opens a login page in your browser.",
            action: { kind: "command", text: "wilma login" }
          },
          {
            title: "Look things up",
            body: "Run wilma on its own for an interactive menu, or wilma --help for every command.",
            action: { kind: "command", text: "wilma summary\nwilma schedule tomorrow\nwilma exams" }
          }
        ],
        others: [keychainOption("wilma config secrets auto").en]
      },
      fi: {
        name: "Terminaali",
        tagline: "Ilman avustajaa",
        summary: "Komentorivi tuntuu omimmalta? wilma-CLI näyttää samat tiedot terminaalissa ja antaa skripteille ja agenteille jäsenneltyä dataa (JSON).",
        steps: [
          {
            title: "Asenna",
            body: "Vaatii Node.js:n version 20 tai uudemman.",
            action: { kind: "command", text: "npm install -g @wilm-ai/wilma-cli" }
          },
          {
            title: "Kirjaudu",
            body: "Avaa kirjautumissivun selaimeesi.",
            action: { kind: "command", text: "wilma login" }
          },
          {
            title: "Hae tietoja",
            body: "Pelkkä wilma avaa valikon, ja wilma --help listaa kaikki komennot.",
            action: { kind: "command", text: "wilma summary\nwilma schedule tomorrow\nwilma exams" }
          }
        ],
        others: [keychainOption("wilma config secrets auto").fi]
      }
    }
  },
  {
    id: "mcp",
    logo: "/logos/mcp.svg",
    brand: "MCP",
    guide: {
      en: {
        name: "Other assistants",
        tagline: "Local MCP server",
        summary: "WilmAI gives your assistant tools to read Wilma. Your app needs to support local MCP servers (stdio) and your computer needs Node.js 20.18.1 or newer.",
        steps: [
          {
            title: "Add a local MCP server named wilma",
            body: "In your app’s MCP settings, use this startup command. If the app has separate fields, enter npx as the command and the remaining words as individual arguments.",
            action: { kind: "command", text: MCP_COMMAND }
          },
          { title: "Save the settings and ask about school", body: firstAsk.en }
        ],
        others: [
          {
            title: "Does your app use a JSON configuration file?",
            body: "Use this instead of the command above. If you already have an mcpServers section, add just the wilma entry to it.",
            action: { kind: "command", text: MCP_CONFIG }
          }
        ]
      },
      fi: {
        name: "Muut avustajat",
        tagline: "Paikallinen MCP-palvelin",
        summary: "WilmAI antaa avustajallesi työkalut Wilman lukemiseen. Sovelluksen pitää tukea paikallisia MCP-palvelimia (stdio). Tarvitset myös Node.js:n version 20.18.1 tai uudemman.",
        steps: [
          {
            title: "Lisää paikallinen MCP-palvelin nimellä wilma",
            body: "Anna tämä käynnistyskomento sovelluksen MCP-asetuksissa. Jos komennolle ja argumenteille on omat kenttänsä, kirjoita komennoksi npx ja lisää loput sanat yksitellen argumenteiksi.",
            action: { kind: "command", text: MCP_COMMAND }
          },
          { title: "Tallenna asetukset ja kysy koulusta", body: firstAsk.fi }
        ],
        others: [
          {
            title: "Käyttääkö sovelluksesi JSON-asetustiedostoa?",
            body: "Voit käyttää tätä asetusta yllä olevan komennon sijaan. Jos tiedostossa on jo mcpServers-osio, lisää siihen vain wilma-kohta.",
            action: { kind: "command", text: MCP_CONFIG }
          }
        ]
      }
    }
  }
];
