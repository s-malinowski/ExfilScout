import assert from "node:assert/strict";
import test from "node:test";
import { assign, parse, plain } from "./wiki.ts";

// Shaped like the pages of the wiki, but written for this test.
const PAGE = `==Requirements==
* Must be level 8 to start this quest.

==Objectives==
* Mark the vans

==Guide==
{|class="wikitable"
! colspan="6" |Related Quest Items
|-
!Icon
!Item name
!Amount
!Requirement
!'''[[Found in raid|Find in raid]]'''
!Notes
|-
|[[File:Marker icon.png|link=Marker]]
|[[Marker]]
|2
|Required
!N/A
|-
|Any [[food]] item
|5
|Handover item
!<font color="red">Yes</font>
|}
Van 1 stands at the "Tunnel" gate. The second van is next to the [[Hangar|big hangar]].<br/>
<li style="display: inline-block;"><gallery widths="300" mode="packed">
File:VanMap.png|Both spots on the map
File:Van_a.png|Van 1 at the gate
File:Van b.png|alt=x|Van 2 at the [[Hangar]]
</gallery></li>

====Third spawn====
Behind the fuel tanks.
<gallery>
File:Tanks.jpg
</gallery>
{{Navbox quests}}
[[Category:Quests]]
[[de:Wagen]]
`;
const objectives = [{ id: "a", description: "Locate and mark the first van" }, { id: "b", description: "Locate and mark the second van" }, { id: "c", description: "Reach the fuel tanks" }];

test("a page becomes steps, pictures, items and conditions", () => {
  const g = parse(PAGE);
  assert.deepEqual(g.conditions, ["Must be level 8 to start this quest."]);
  assert.deepEqual(g.wanted, [{ name: "Marker", amount: "2", role: "Required", fir: false, note: "" }, { name: "Any food item", amount: "5", role: "Handover item", fir: true, note: "" }]);
  assert.deepEqual(g.parts.map((p) => [p.heading, p.steps]), [[undefined, ['Van 1 stands at the "Tunnel" gate.', "The second van is next to the big hangar."]], ["Third spawn", ["Behind the fuel tanks."]]]);
  assert.deepEqual(g.parts.flatMap((p) => p.photos), [
    { file: "VanMap.png", caption: "Both spots on the map", part: undefined }, { file: "Van a.png", caption: "Van 1 at the gate", part: undefined },
    { file: "Van b.png", caption: "Van 2 at the Hangar", part: undefined }, { file: "Tanks.jpg", caption: "", part: "Third spawn" },
  ]);
});

test("pictures go to the objective they show, and unclear ones to none", () => {
  const a = assign(parse(PAGE), objectives);
  assert.deepEqual(Object.values(a).map((x) => x.photos.map((p) => p.file)), [["Van a.png"], ["Van b.png"], ["Tanks.jpg"]]);
  assert.deepEqual(a.b.steps, ["The second van is next to the big hangar."]);
});

test("text without a guide or with broken markup gives plain words", () => {
  assert.deepEqual(parse("==Dialogue==\nHello"), { parts: [], wanted: [], conditions: [] });
  assert.equal(plain("'''Go''' to [[A|the <b>gate</b>]] &amp; {{node|wait}} <script>x</script>[http://a.b c]"), "Go to the gate & wait xc");
  assert.equal(parse("==Guide==\nOne.\n\n==Guide==\nTwo.").parts[0].steps.length, 2, "a section written twice counts whole");
});
