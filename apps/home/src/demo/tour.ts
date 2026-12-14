/**
 * The Home tour's Today reading, based on the published sample-family screenshots.
 * Only the capture script imports this fixture. The app builds the feed and agenda
 * from the same records it would use after reading the messages.
 */
import { today } from "../data/dates";
import { noteGroups } from "../data/feed";
import type { JevRecord, LunaEvent, LunaRecord } from "../data/model";
import type { AppState } from "../data/store";
import { TRIAGE_QS } from "../jev/questions";
import { demoTranslations } from "./translations";

export function tourReading(state: AppState) {
  const snap = state.snapshot;
  if (snap?.account.via !== "demo" || state.settings.aiProvider !== "off" || today() !== "2026-10-21") {
    throw new Error("The tour reading requires the sample family on 21 October 2026 with AI off.");
  }

  const messages = Object.values(snap.messages);
  const english = state.settings.translateTo === "en";
  const jev: Record<string, JevRecord> = {};
  const luna: Record<string, LunaRecord> = {};
  const stamp = { at: Date.now(), hash: "tour", model: "tour" };
  const event = (kind: LunaEvent["kind"], date: string, title: string, quote: string, start: string | null = null): LunaEvent => ({
    kind, date, title, quote, start, end: null, endDate: null, forWhom: "pupils_class", pDate: 1, pCalendar: 1,
  });

  // Match the source text rather than relying on message IDs assigned in array order.
  function read(subject: string, step: string | null, deadline: string | null = null, events: LunaEvent[] = []) {
    const message = messages.find((m) => m.subject?.startsWith(subject));
    const text = message?.thread?.content;
    if (!message || !text || (step && !text.includes(step)) || events.some((e) => !text.includes(e.quote))) {
      throw new Error(`The sample message changed. Check the tour reading for ${subject}.`);
    }
    const key = `m:${message.id}`;
    jev[key] = { ...stamp, qs: TRIAGE_QS, answers: { needs_action: { type: "noul", noul: step ? 1 : 0 } } };
    luna[key] = { ...stamp, v: "tour", dropped: 0, events, action: step ? { quote: step, deadline, pRequired: 1 } : null };
    return key;
  }

  const trip = read("Metsäretki Nuuksioon", "Palauttakaa retkilupa allekirjoitettuna to 22.10. mennessä tai vastatkaa tähän viestiin, että lapsenne saa osallistua.", "2026-10-22", [
    event("trip", "2026-10-23", "Metsäretki Nuuksioon", "Lähdemme perjantaina 23.10. metsäretkelle Nuuksioon.", "08:30"),
  ]);
  const evening = read("Vanhempainilta", "Ilmoittauduttehan Wilman lomakkeella pe 23.10. mennessä, jotta osaamme varata kahvia riittävästi.", "2026-10-23", [
    event("event", "2026-10-27", "Vanhempainilta", "tervetuloa koulun vanhempainiltaan ti 27.10. klo 18.00 koulun auditorioon.", "18:00"),
  ]);
  const invite = read("Kutsu oppimiskeskusteluun", "Valitkaa sopiva aika alta.");
  read("Huomenna koulu alkaa", null, null, [
    event("schedule", "2026-10-22", english ? "The school day starts later" : "Myöhäinen koulun aloitus",
      "3B:n koulupäivä alkaa huomenna to 22.10. vasta klo 10.15.", "10:15"),
  ]);
  read("Poissaolon selvitys", "Voisitteko kuitata poissaolon Wilmassa tai vastata tähän viestiin?");
  read("Liikunta ulkona", "Huolehdittehan, että mukana on lämmin ja sateenkestävä vaatetus sekä ulkokengät.");
  read("Terveystarkastukset", "Täyttäkää ennen tarkastusta esitietolomake, jonka lähetän Wilmaan lomakkeena.");
  read("Kotitalouden ryhmätyö", "Kertokaa minulle, jos lapsellanne on ruoka-aineallergioita, jotka meidän pitää huomioida ryhmien suunnittelussa.");

  const note = snap.children.flatMap((c) => noteGroups(c.number, snap.perChild[c.number].notes))
    .find((n) => n.note?.startsWith("Fysiikan rästikoe"));
  if (!note) throw new Error("Missing the sample family's physics exam.");
  const exam = event("exam", note.date, english ? "Physics make-up exam" : "Fysiikan rästikoe",
    english ? "Physics make-up exam at the end of the lesson at 9.15." : "Fysiikan rästikoe tunnin lopussa klo 9.15.", "09:15");
  luna[note.key] = { ...stamp, v: "tour", dropped: 0, events: [{ ...exam, forWhom: "this_pupil" }] };

  const translations = demoTranslations({ ...state, jev, luna });
  if (english) {
    // Keep the wording and line wraps of the published English reading.
    translations[trip].title = "Forest trip to Nuuksio on Fri 23.10.";
    translations[trip].action = "Please return the signed trip permission form by Thursday 22.10. or reply to this message to give permission.";
    translations[evening].title = "Parents' evening Tuesday 27.10. at 18.00";
    translations[evening].action = "Please register using the form in Wilma by Friday 23.10. so we can reserve enough coffee.";
    translations[invite].title = "Invitation to a learning discussion [oppimiskeskustelu]";
    translations[invite].action = "Please choose a suitable time below.";
  }
  return { jev, luna, translations };
}
