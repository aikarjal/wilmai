// An invitation's slots with what the family can do with each now, for choosing a time.
import assert from "node:assert/strict";
import { invitationSlots } from "../dist/agent-data.js";

const at = (day, hour) => new Date(`2027-01-${day}T${String(hour).padStart(2, "0")}:00:00+02:00`);
const slot = (id, hour, extra = {}) => ({
  id, start: at(20, hour), end: at(20, hour), enrollStart: at(1, 8), enrollEnd: at(18, 23), cancelUntil: at(18, 23),
  info: "", subject: "Vanhempainvartti", maxPeople: 1, peopleCount: 0, selected: false, selectedByOther: null,
  wilmaState: "available", canDecline: true, declined: false, ...extra,
});
const invitation = (slots, extra = {}) => ({ mustApply: true, canDecline: true, declined: false, slots, ...extra });
const now = at(10, 12);

const open = invitationSlots(invitation([slot("a", 14), slot("b", 15, { peopleCount: 1 }), slot("c", 16, { enrollStart: at(15, 8) })]), now);
assert.equal(open.open, 1);
assert.deepEqual(open.slots.map((s) => [s.id, s.state]), [["a", "open"], ["b", "full"], ["c", "not-yet"]]);
assert.equal(open.slots[0].places, "0/1");
assert.deepEqual(open.slots[0].signUpUntil, at(18, 23));
assert.deepEqual(open.slots[2].opens, at(15, 8));
assert.equal(open.canDecline, true);

const chosen = invitationSlots(invitation([slot("a", 14, { selected: true, peopleCount: 1, wilmaState: "selected-cancellable" }), slot("b", 15)]), now);
assert.deepEqual(chosen.slots.map((s) => s.state), ["chosen", "taken"]);
assert.deepEqual(chosen.slots[0].cancelUntil, at(18, 23));
assert.equal(chosen.open, 0);

const other = invitationSlots(invitation([slot("a", 14, { selectedByOther: "Toinen Huoltaja (Aino, 3A)", wilmaState: "selected-other" })], { declined: true }), now);
assert.equal(other.slots[0].chosenBy, "Toinen Huoltaja (Aino, 3A)");
assert.equal(other.declined, true);

console.log("mcp-invitation-slots: all assertions passed");
