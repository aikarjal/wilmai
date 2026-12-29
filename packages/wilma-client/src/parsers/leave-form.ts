/*
 * The form for leave that's known in advance, such as a trip: "Exemption from
 * schoolwork" / "Lyhytaikainen poissaolo koulutyöstä". Cities make their own
 * application forms, so this knows one, as Helsinki has it (December 2026),
 * and takes no other for it: its name, its questions and their order have to
 * be the same, in English or Finnish. Its number says nothing by itself (314
 * in Finnish and 618 in English, for the same child).
 */
import type { Cheerio, CheerioAPI } from "cheerio";
import type { ApplicationForm, SchoolApplications } from "../types.js";
import { isoDates, words } from "./applications.js";
import { readForm, type AnyNode, type WilmaForm } from "./forms.js";

const NAMES = ["Exemption from schoolwork", "Lyhytaikainen poissaolo koulutyöstä"];

const QUESTIONS = [
  { is: "from", kind: "date", labels: ["First day of absence", "Poissaolo alkaa"] },
  { is: "to", kind: "date", labels: ["Last day of absence", "Poissaolo päättyy"] },
  { is: "reason", kind: "textarea", labels: ["Reason for absence", "Poissaolon syy"] },
  { is: "guardian", kind: "text", labels: ["Name of the guardian applying", "Lomakkeen täyttäjä"] },
] as const;

/** What Wilma fills in itself; a hidden field more could be a question that isn't known. */
const HIDDEN = ["checkcode", "editid", "formid", "formkey", "sid"];
const INSTRUCTIONS = ["Instructions", "Ohjeet"];

export interface LeaveForm {
  form: WilmaForm;
  /** The name of the field for each question. */
  fields: { from: string; to: string; reason: string; guardian: string };
  /** The guardian applying, as Wilma filled it in. */
  guardian: string;
  maxReasonLength: number | null;
  guidance: string;
}

const same = (a: string, b: string) => normal(a) === normal(b);
const normal = (text: string) => text.replace(/\u00ad/g, "").replace(/\s+/g, " ").trim().normalize("NFC").toLowerCase();
const oneOf = (known: readonly string[], text: string) => known.some((k) => same(k, text));

/** The leave forms among those Wilma offers (two when a child has two schools). */
export function leaveFormsOf(forms: ApplicationForm[]): ApplicationForm[] {
  return forms.filter((form) => oneOf(NAMES, form.name));
}

/** The leave form on its own page, or what's different from the one that's known. */
export function parseLeaveForm($: CheerioAPI, pageUrl: string, link: ApplicationForm): LeaveForm | string {
  const found = formsWithId($, link.id);
  if (found.length !== 1) return "the form isn't on its page";
  if (childOf(pageUrl) !== childOf(link.path)) return "it's on another child's page";
  const form = readForm($, found, pageUrl);
  if (pathOf(form.action) !== pathOf(link.path)) return "it posts somewhere else";
  const value = (name: string) => form.fields.filter(([n]) => n === name).map(([, v]) => v);

  const controls = found.find("input[name], select[name], textarea[name]").toArray().map((el) => $(el)).filter((el) => el.attr("name"));
  const typeOf = (el: Cheerio<AnyNode>) => (el.is("input") ? (el.attr("type") ?? "text").toLowerCase() : el.is("textarea") ? "textarea" : "select");
  const hidden = controls.filter((el) => typeOf(el) === "hidden").map((el) => el.attr("name")!);
  if (hidden.sort().join() !== HIDDEN.join()) return "its hidden fields are different";
  if (value("editid")[0] !== "0") return "it isn't a new application";
  if (HIDDEN.some((name) => !value(name)[0])) return "a key is missing";
  if (!isOneSchool(form, link, pageUrl)) return "it's for another school";

  const asked = controls.filter((el) => !["hidden", "submit", "image", "button", "reset"].includes(typeOf(el)));
  const isAsked = QUESTIONS.every(({ kind, labels }, i) => {
    const el = asked[i];
    if (!el?.attr("id") || (el.attr("data-type") ?? typeOf(el)) !== kind || el.attr("disabled") !== undefined) return false;
    const label = $("label").filter((_, l) => $(l).attr("for") === el.attr("id")).first();
    return oneOf(labels, words(label).replace(/[\s:*]+$/, ""));
  });
  const names = asked.map((el) => el.attr("name")!);
  if (!isAsked || asked.length !== QUESTIONS.length || new Set(names).size < names.length) return "it asks for other things";
  if (!form.buttons.some((button) => button.name === "savebtn")) return "it has no save button";

  const [from, to, reason, guardian] = names;
  const max = Number(asked[2].attr("maxlength"));
  // Only the panel that says it's instructions: the next one shows the child's birthday and address.
  const first = found.find(".panel").first();
  const guidance = oneOf(INSTRUCTIONS, words(first.find("h1, h2, h3, h4").first())) ? words(first.find("p")) : "";
  return { form, fields: { from, to, reason, guardian }, guardian: value(guardian)[0].trim(), maxReasonLength: max > 0 ? max : null, guidance };
}

/** Whether a page shows this application saved: this child's, with a number of its own, and exactly what was sent. */
export function showsSavedLeave($: CheerioAPI, pageUrl: string, link: ApplicationForm, sent: [string, string][], sid?: string): boolean {
  const found = formsWithId($, link.id);
  if (found.length !== 1) return false;
  const child = childOf(link.path);
  if (childOf(pageUrl) !== child) return false;
  let form: WilmaForm;
  try {
    form = readForm($, found, pageUrl);
  } catch {
    return false; // it points outside Wilma
  }
  if (!isOneSchool(form, link, pageUrl) || form.fields.some(([name, value]) => name === "sid" && value !== sid)) return false;
  if (!form.action.startsWith(`${child}/forms/`)) return false;
  const shows = (name: string, right: (value: string) => boolean) => {
    const values = form.fields.filter(([n]) => n === name).map(([, v]) => v);
    return values.length === 1 && right(values[0]);
  };
  return (
    shows("formid", (id) => id === link.id) &&
    shows("editid", (id) => /^[1-9]\d*$/.test(id)) &&
    sent.every(([name, text]) => shows(name, (shown) => same(isoDates(shown), isoDates(text))))
  );
}

/**
 * How many applications on this form wait for a decision. Null when that isn't
 * sure: part of the list wasn't understood, or another form has the same name
 * with a code before it.
 */
export function waitingOn(page: SchoolApplications | null, link: ApplicationForm): number | null {
  if (!page?.complete) return null;
  // The list has a short code before the form's name that the menu doesn't: "A1 Exemption from schoolwork".
  const isNamed = (listed: string) => same(listed, link.name) || same(listed.replace(/^[a-zåäö]{1,2}\d{1,2} /i, ""), link.name);
  if (page.forms.some((form) => !same(form.name, link.name) && isNamed(form.name))) return null;
  return page.applications.filter((a) => a.waiting && a.form !== null && isNamed(a.form)).length;
}

const formsWithId = ($: CheerioAPI, id: string) => $("form").filter((_, f) => $(f).find('input[name="formid"]').first().attr("value") === id);
/** "/!123" of an address or a path on this Wilma. */
const childOf = (address: string) => /^\/![^/]+/.exec(new URL(address, "https://wilma.invalid").pathname)?.[0] ?? "";
/** A child can have two schools: every place that names one (sid) has to name the same. */
function isOneSchool(form: WilmaForm, link: ApplicationForm, pageUrl: string): boolean {
  const inAddresses = [link.path, pageUrl, form.action].flatMap((address) => new URL(address, "https://wilma.invalid").searchParams.getAll("sid"));
  const onForm = form.fields.filter(([name]) => name === "sid").map(([, value]) => value);
  return new Set([...inAddresses, ...onForm]).size <= 1;
}
const pathOf = (path: string) => path.split("?")[0].replace(/\/$/, "");
