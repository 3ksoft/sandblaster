// What the host leaves to a game under the UI, on /?scene=tuning&input=overlay.
// The game has listeners like the ones of kit's Input.
const seen = [];
const game = () => seen.splice(0).join(" ");
for (const type of ["keydown", "keyup", "pointerdown", "pointerup", "pointermove", "wheel", "mousedown", "click", "contextmenu"]) {
	window.addEventListener(type, e => {
		if (type === "keydown" && e.target.matches("input, textarea, select")) return;
		seen.push(e.key ? `${type}:${e.key}` : type);
	});
}
canvas.style.cursor = "crosshair";
const beside = [canvas.clientWidth - 20, canvas.clientHeight - 20];

await key("w");
check("without a field the keys belong to the game", game(), "keydown:w keyup:w");
await click(beside);
check("so does a press beside the panel", game(), "pointermove pointerdown mousedown pointerup click");
check("and the cursor", canvas.style.cursor, "crosshair");

await click(place("filter"));
check("a press on a field stays in the UI", game(), "");
check("the hidden input has focus", document.activeElement.localName, "input");
check("text cursor", canvas.style.cursor, "text");
await type("jump");
check("letters reach the field and the game gets only releases", [tuning.filter, game()], ["jump", "keyup:j keyup:u keyup:m keyup:p"]);
await key("a", true);
await key("c", true);
await key("End");
await key("v", true);
check("copy and paste", tuning.filter, "jumpjump");
await key("a", true);
await key("x", true);
check("cut", tuning.filter, "");
await key("v", true);
await key("Backspace");
check("Backspace", tuning.filter, "jumpjum");
await key("Escape");
await key("t");
check("a letter with a shortcut is typed", [tuning.filter, window.gui.state.theme], ["t", 0]);

await key("a", true);
await compose("´");
check("a composition changes nothing yet", [tuning.filter, ui.editing.selected], ["t", "t"]);
await __input("insertText", { text: "é" });
check("its result replaces the selection", tuning.filter, "é");
await key("Escape");
await compose("so");
await click(place("gravity number"));
check("a press elsewhere finishes the composition where it began", [tuning.filter, value("gravity")], ["so", 9.8]);
tuning.filter = "";
host.update();
await click(place("gravity number"));
await type("12");
game();
await key("Enter");
check("Enter commits and gives the keyboard back", [value("gravity"), document.activeElement.localName, game()], [12, "body", "keyup:Enter"]);
await key("w");
check("the next key is for the game", game(), "keydown:w keyup:w");
await key("t");
check("a shortcut is not for the game", [window.gui.state.theme, game()], [1, "keyup:t"]);

await mouse("mouseMoved", place("wind control"));
await mouse("mousePressed", place("wind control"));
await mouse("mouseMoved", beside);
check("a drag goes on beside the panel", [value("wind"), game()], [10, ""]);
await mouse("mouseReleased", beside);
check("until its release", game(), "");
await mouse("mouseMoved", beside);
check("then the pointer is for the game again", [game(), canvas.style.cursor], ["pointermove", "crosshair"]);
await click(place("world", 0.9), "right");
check("the right button over the panel is not for the game", game(), "");

const wheel = ([x, y]) => __input("dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: 30 });
await wheel(place("wind"));
await sleep(50);
const overPanel = game();
await wheel(beside);
await sleep(50);
check("the wheel", [overPanel, game()], ["", "wheel"]);

const other = document.body.appendChild(document.createElement("input"));
other.style.cssText = "position:fixed;right:0;top:0";
await click(place("filter"));
await type("so");
other.focus();
check("another field of the page ends the editing", [ui.editing, tuning.filter], [null, "so"]);
await type("ab");
check("and keeps its text", [other.value, tuning.filter], ["ab", "so"]);
await click(place("solver control"));
check("until a press on the UI", document.activeElement.localName, "body");
await key("Escape");
other.remove();

game();
await mouse("mouseMoved", place("solver", 0.1));
await sleep(700);
check("a tooltip needs no timer of the page", ui.boxes.some(({ id }) => ui.element(id).props.children === "world.solver"), true);
host.detach();
await mouse("mouseMoved", place("solver", 0.1));
check("after detach the page gets everything", [game(), canvas.style.cursor, document.querySelector("input")], ["pointermove", "crosshair", null]);
