import * as cheerio from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import type { ApplicationForm, SchoolApplication, SchoolApplications } from "../types.js";
import { wilmaPath, type AnyNode } from "./forms.js";

type Column = Exclude<keyof SchoolApplication, "waiting" | "other">;

/** Wilma's column headings. English and Finnish as seen in Helsinki (December 2026); "Päätöksen päivämäärä" from a school's guide. */
const COLUMNS = new Map<string, Column>([
  ["school", "school"], ["koulu", "school"],
  ["application", "form"], ["hakemus", "form"],
  ["application date", "applied"], ["hakemuksen pvm", "applied"],
  ["decision", "decision"], ["päätös", "decision"],
  ["decision date", "decided"], ["päätöksen pvm", "decided"], ["päätöksen päivämäärä", "decided"],
  ["decision valid", "valid"], ["päätöksen voimassaolo", "valid"],
]);

/** What Wilma writes instead of an empty list, from a school's guide. The words in other languages haven't been seen. */
const NONE = "opiskelijalla ei ole hakemuksia tai päätöksiä.";

/**
 * "Applications and decisions" (Hakemukset ja päätökset): what the family has
 * applied for, what the school decided, and the forms Wilma offers. A list
 * built in another way isn't guessed at: `complete` is then false.
 */
export function parseApplicationsHtml(html: string, pageUrl: string): SchoolApplications {
  const $ = cheerio.load(html);
  const lists = $("table").toArray().map((table) => parseTable($, $(table))).filter((list) => list !== null);
  const forms = parseApplicationForms($, pageUrl);
  // Two lists: it isn't known what each holds, or whether a row is in both.
  if (lists.length > 1) return { applications: [], forms, complete: false };
  const saysNone = () => $("main p, main div, main td").toArray().some((el) => words($(el)).toLowerCase() === NONE);
  const [list] = lists;
  return {
    applications: list?.applications ?? [],
    forms,
    complete: /<\/html>/i.test(html) && (list ? list.complete : saysNone()),
  };
}

/** A table's rows, or null when it isn't the list (Wilma's page also has tables about cookies). */
function parseTable($: CheerioAPI, table: Cheerio<AnyNode>): Pick<SchoolApplications, "applications" | "complete"> | null {
  const rows = table.find("tr").toArray();
  const at = rows.findIndex((tr) => $(tr).children("th").length > 0 && !$(tr).children("td").length);
  if (at === -1 || $(rows[at]).children("[colspan], [rowspan]").length) return null;
  const headings = $(rows[at]).children("th").toArray().map((th, i) => words($(th)) || `column ${i + 1}`);
  const columns = headings.map((heading) => COLUMNS.get(heading.toLowerCase()) ?? null);
  const known = columns.filter((column) => column !== null);
  if (!known.includes("form") || !known.includes("decision") || new Set(known).size < known.length) return null;

  const applications: SchoolApplication[] = [];
  let complete = at === 0;
  for (const tr of rows.slice(at + 1)) {
    const cells = $(tr).children("td, th").toArray();
    const row: SchoolApplication = { school: null, form: null, applied: null, decision: null, decided: null, valid: null, waiting: false };
    const other = new Map<string, string>();
    cells.forEach((cell, i) => {
      const text = words($(cell));
      const column = columns[i];
      if (!text) return;
      if (column) row[column] = ["applied", "decided", "valid"].includes(column) ? isoDates(text) : text;
      else other.set(headings[i], [other.get(headings[i]), text].filter(Boolean).join("; "));
    });
    // A cell too few or too wide would put the others under the wrong headings.
    if (cells.length !== columns.length || $(tr).children("[colspan], [rowspan]").length || !(row.form || row.decision)) {
      complete = false;
      continue;
    }
    // "Nothing about a decision" has to be sure: not a picture without words, nor something in a column that isn't known.
    // While an application waits, Wilma has a link without words there.
    const pictured = $(cells[columns.indexOf("decision")]).children().toArray().some((el) => !isBareLink($(el)));
    row.waiting = known.includes("decided") && !row.decision && !row.decided && !row.valid && !pictured && !other.size;
    if (other.size) row.other = Object.fromEntries(other);
    applications.push(row);
  }
  return { applications, complete };
}

/** A link with an address and nothing else: no picture in it, and no title or class that could say or show something. */
function isBareLink(el: Cheerio<AnyNode>): boolean {
  return el.is("a") && !el.children().length && Object.keys(el.attr() ?? {}).join() === "href";
}

/** The links to new applications for the child whose page this is. */
function parseApplicationForms($: CheerioAPI, pageUrl: string): ApplicationForm[] {
  const child = /^\/![^/]+/.exec(new URL(pageUrl).pathname)?.[0] ?? "";
  const forms = new Map<string, ApplicationForm>();
  $("a[href]").each((_, a) => {
    let path: string;
    try {
      path = wilmaPath($(a).attr("href") ?? "", pageUrl);
    } catch {
      return; // another site, or no address at all
    }
    if (!path.startsWith(`${child}/forms/`)) return;
    const id = /^\/forms\/(\d+)\/new\/?(?:\?|$)/.exec(path.slice(child.length))?.[1];
    const name = words($(a));
    if (id && name) forms.set(path, { id, name, path });
  });
  return [...forms.values()];
}

/** An element's words, with a space between its parts: `<div>Myönnetty</div><div>Laine</div>` isn't "MyönnettyLaine". */
export function words(nodes: Cheerio<AnyNode>): string {
  const out: string[] = [];
  const walk = (node: AnyNode): void => {
    if (node.type === "text") out.push(node.data);
    else if ("children" in node) node.children.forEach(walk);
  };
  nodes.toArray().forEach(walk);
  return out.join(" ").replace(/\u00ad/g, "").replace(/\s+/g, " ").trim();
}

/** Every date in a text as YYYY-MM-DD. A day that doesn't exist, such as 31.2., stays as Wilma wrote it. */
export function isoDates(text: string): string {
  return text.replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g, (written, d: string, m: string, y: string) => {
    const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    const date = new Date(`${iso}T12:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : written;
  });
}
