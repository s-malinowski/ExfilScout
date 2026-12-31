import assert from "node:assert/strict";
import test from "node:test";
import { clean } from "./report.ts";

test("a report holds no Windows user name and no email", () => {
  assert.equal(clean("cannot read C:\\Users\\Jan Kowalski\\AppData\\x.json or C:/Users/jan/y, ask jan.k@mail.example.com"), "cannot read C:\\Users\\…\\AppData\\x.json or C:/Users/…/y, ask …@…");
  assert.equal(clean('{"path":"C:\\\\Users\\\\jan\\\\z"}'), '{"path":"C:\\\\Users\\\\…\\\\z"}');
});
