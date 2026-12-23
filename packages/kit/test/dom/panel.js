// The panel on the example page. See tools/pageInput.js for the helpers.
const { TUNING, calls, tuning, remove } = window.kit;
const panel = document.querySelector("#tuning"), toggle = document.querySelector("#tuning-toggle");
const find = (selector, text = "", among = panel) =>
	[...among.querySelectorAll(selector)].find(node => node.textContent.includes(text));
const row = label => find(".row", label);
const at = (node, across = 0.5) => {
	const { x, y, width, height } = node.getBoundingClientRect();
	return [x + across * width, y + height / 2];
};
const button = label => find("button", label);
const visible = node => node.getBoundingClientRect().height > 0;
const opened = () => [...panel.querySelectorAll("details[open]")].map(node => node.firstChild.firstChild.data).join(" ");
const saved = key => JSON.parse(localStorage.getItem("example." + key));
const count = () => panel.querySelector(".count").textContent;
const applied = () => calls.splice(0).join(" ");

// A game under the panel, with listeners like the ones of kit's Input.
const seen = [];
const game = () => seen.splice(0).join(" ");
window.addEventListener("keydown", e => { if (!e.target.matches("input, textarea, select")) seen.push(e.key); });

check("opens as the game asks", [visible(panel), visible(toggle), opened()], [true, false, "general world"]);
check("hints from comments", row("seed").querySelector("label").title, "world.seed\n\nThe same seed makes the same level.");

const slider = row("gravity").querySelector("input[type=range]"), field = row("gravity").querySelector("input[type=text]");
await mouse("mouseMoved", at(slider, 0.3));
await mouse("mousePressed", at(slider, 0.3));
await mouse("mouseMoved", at(slider, 0.8));
await mouse("mouseReleased", at(slider, 0.8));
await sleep(20);
check("a slider sets the value and the field", [TUNING.gravity > 20, field.value], [true, String(TUNING.gravity)]);
check("counts", [count(), find("summary", "general").textContent, row("gravity").classList.contains("changed")], ["1 changed", "general1", true]);
await key("w");
check("the game has the keyboard after a drag", game(), "w");

await click(at(field));
await type("12,5");
check("typing changes nothing yet", TUNING.gravity === 12.5, false);
await key("Enter");
check("Enter sets the number", [TUNING.gravity, field.value, document.activeElement === field], [12.5, "12.5", false]);
check("the game does not see what is typed", game(), "");
await click(at(field));
await type("100");
await key("Escape");
check("Escape brings the number back", [TUNING.gravity, field.value], [12.5, "12.5"]);
await click(at(field));
await type("x");
await click(at(row("seed").querySelector("input[type=text]")));
check("so does a text that is not a number", [TUNING.gravity, field.value], [12.5, "12.5"]);
await type("5000");
await key("Enter");
check("a slider grows for a typed number", [TUNING.world.seed, row("seed").querySelector("input[type=range]").max], [5000, "8000"]);
check("a change that waits highlights the button", button("Restart").classList.contains("hint"), true);
await click(at(button("Restart")));
check("until the game has restarted", [button("Restart").classList.contains("hint"), applied()], [false, "restart"]);

await click(at(row("bounds").querySelectorAll("input")[2]));
await type("40");
await key("Enter");
check("one number of an array", TUNING.world.bounds, [-50, -30, 40, 30]);
check("undo of one value", visible(row("bounds").querySelector(".undo")), true);
await click(at(row("bounds").querySelector(".undo")));
check("and it is gone", [TUNING.world.bounds, getComputedStyle(row("bounds").querySelector(".undo")).visibility], [[-50, -30, 50, 30], "hidden"]);

await click(at(find("summary", "player")));
await sleep(50);
check("a section opens and is remembered", [opened(), saved("tuningUi").sections], ["general world player", ["general", "world", "player"]]);
await click(at(row("doubleJump").querySelector("input")));
check("checkbox", TUNING.player.doubleJump, false);
row("controller").querySelector("select").focus();
await key("f");
check("select", TUNING.player.controller, "foot");
check("applies after a pause", applied(), "");
await sleep(400);
check("once", applied(), "respawn");

const filter = panel.querySelector(".filter");
await click(at(filter));
await type("speed");
await sleep(50);
check("a search shows and opens what it finds", [opened(), visible(row("speed")), visible(row("controller"))], ["player", true, false]);
await key("Escape");
await sleep(50);
check("Escape ends it and the sections come back", [opened(), filter.value, saved("tuningUi").sections],
	["general world player", "", ["general", "world", "player"]]);

TUNING.world.wind = 4;
await sleep(600);
check("shows what the game changes", row("wind").querySelector("input[type=text]").value, "4");
await sleep(300);
check("saves only changes", saved("tuning"), {
	gravity: { value: 12.5, base: 9.8 },
	"world.seed": { value: 5000, base: 230 },
	"world.wind": { value: 4, base: -1.5 },
	"player.controller": { value: "foot", base: "wheel" },
	"player.doubleJump": { value: false, base: true },
});

let copied = "";
navigator.clipboard.writeText = async text => { copied = text; };
await click(at(button("Copy")));
await sleep(20);
check("copies the changes", [copied.split("\n").length, copied.split("\n")[1], count()], [6, "gravity: 12.5 // 9.8", "5 copied"]);
Object.defineProperty(navigator, "clipboard", { value: undefined });
await click(at(button("Copy")));
await sleep(20);
check("says when there is no clipboard", count(), "clipboard blocked, see the console");
await click(at(button("Reset")));
check("resets all", [TUNING.gravity, TUNING.world.wind, TUNING.player.controller, count()], [9.8, -1.5, "wheel", "5 reset"]);

game();
await key("F2");
check("F2 hides the panel", [visible(panel), visible(toggle), document.body.classList.contains("tuning-open"), game()], [false, true, false, "F2"]);
const own = document.createElement("style");
own.textContent = "#tuning-toggle { right: 52px; }";
document.head.append(own);
check("the styles of the game win", getComputedStyle(toggle).right, "52px");
own.remove();
await click(at(toggle));
check("the button shows it", [visible(panel), saved("tuningUi").open], [true, true]);
remove();
await key("F2");
check("removed", [document.querySelector("#tuning, #tuning-toggle"), document.querySelectorAll("head style").length], [null, 1]);
