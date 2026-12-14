import { setNow } from "./shim.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../src/data/model.ts";
import { getState, setState } from "../src/data/store.ts";
import { buildFeed, needsYou } from "../src/data/feed.ts";
import { readExamEntries } from "../src/data/calendar.ts";
import { currentTranslation, translationSource, translationTarget } from "../src/ai/translate.ts";
import { demoEnglish, demoSnapshot } from "../src/demo/demo.ts";
import { demoPhrase, demoTranslations } from "../src/demo/translations.ts";
import { tourReading } from "../src/demo/tour.ts";

// The sample family comes translated into English (the Home page's tour shows it so), without AI: each of its Finnish
// texts is written with its English (src/demo/demo.ts). A new text without its English shows here.
const settings = { ...DEFAULT_SETTINGS, aiProvider: "off" as const, translateTo: "en" as const };

test("the sample family translates into English without AI, and only into English", () => {
  setState({ snapshot: demoSnapshot(), settings });
  assert.equal(translationTarget(settings), "en");
  assert.equal(translationTarget({ ...settings, translateTo: "sv" }), null);
  assert.equal(translationTarget({ ...settings, translateTo: "off" }), null);
});

test("every message, bulletin and note of it has its English", () => {
  setState({ snapshot: demoSnapshot(), settings });
  const state = getState();
  const translations = demoTranslations(state);
  const missing = buildFeed(state)
    .filter((item) => !currentTranslation(translations[item.key], translationSource(item, state.snapshot!), "en"))
    .map((item) => item.title);
  assert.deepEqual(missing, []);
});

test("its subjects, notes and homework have their English, inside the app's own words too", () => {
  assert.equal(demoPhrase("en", "Matematiikka"), "Maths");
  assert.equal(demoPhrase("en", "Selvittämätön poissaolo"), "Unexplained absence");
  assert.equal(demoPhrase("en", "Sign up: Kutsu oppimiskeskusteluun"), "Sign up: Invitation to a learning discussion");
  assert.equal(demoPhrase("sv", "Matematiikka"), undefined);
  for (const [finnish, english] of demoEnglish()) assert.notEqual(english, finnish, finnish);
});

test("the Home tour shows the sample reading in both languages with AI off", () => {
  setNow(Date.parse("2026-10-21T09:40:00+03:00"));
  for (const language of ["en", "fi"] as const) {
    const snapshot = demoSnapshot();
    const english = language === "en";
    setState({ snapshot, settings: { ...settings, language, translateTo: english ? "en" : "off" }, jev: {}, luna: {}, translations: {} });
    const before = getState();
    assert.throws(() => tourReading({ ...before, snapshot: null }), /sample family/);
    setState(tourReading);
    const state = getState();
    assert.equal(state.settings.aiProvider, "off");
    assert.equal(state.settings.openaiKey, "");
    const feed = buildFeed(state);
    const needs = needsYou(feed);
    assert.equal(needs.length, 9);
    const [trip, evening, invite] = needs;
    assert.match(trip.title, /Metsäretki/);
    assert.equal(trip.deadline, "2026-10-22");
    assert.match(evening.title, /Vanhempainilta/);
    assert.equal(evening.deadline, "2026-10-23");
    assert.ok(invite.invite?.awaiting);
    assert.match(feed.find((item) => item.change)!.change!.title, english ? /starts later/ : /Myöhäinen/);
    for (const item of [trip, evening, invite]) {
      assert.ok(item.actionLine);
      if (english) {
        const translation = state.translations[item.key];
        assert.ok(currentTranslation(translation, translationSource(item, snapshot), "en"));
        assert.match(translation.action ?? "", /^Please /);
      } else assert.equal(state.translations[item.key], undefined);
    }
    const exams = readExamEntries(snapshot, feed, state.luna, undefined, { from: "2026-10-21", until: "2026-10-31", children: [] });
    assert.equal(exams.length, 1);
    assert.equal(exams[0].date, "2026-10-28");
    assert.equal(exams[0].time, "09:15");
    assert.equal(exams[0].title, english ? "Physics make-up exam" : "Fysiikan rästikoe");
  }
});
