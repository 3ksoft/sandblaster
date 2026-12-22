// All the controls with the keyboard alone, on /?scene=tuning.
const focused = () => {
	const ring = ui.frame({ width: canvas.clientWidth, height: canvas.clientHeight })
		.findLast(command => command.kind === "rect" && command.border?.width === 2)?.rect;
	const near = (a, b) => Math.abs(a - b) < 0.01;
	const box = ring && ui.boxes.find(({ rect }) =>
		near(rect.x, ring.x + 2) && near(rect.y, ring.y + 2) && near(rect.width, ring.width - 4));
	return box ? ui.element(box.id).key : null;
};
const keys = async (...names) => { for (const name of names) await key(name); };

await keys("Tab");
check("Tab enters the first field", [focused(), ui.editing !== null], ["filter", true]);
await type("a b");
check("a space is typed", tuning.filter, "a b");
await keys("Escape", "Tab");
check("Tab leaves the field, and does not move the focus of the page", document.activeElement.localName, "body");
await keys("Enter");
check("Enter folds a section", tuning.folded, ["camera", "world"]);
await keys(" ");
check("and the space bar unfolds it", tuning.folded, ["camera"]);
await keys("Tab", "ArrowRight", "ArrowRight");
check("arrows move a slider", [focused(), value("gravity")], ["gravity control", 10]);
await keys("Tab");
await type("7,5");
await keys("Enter");
check("a number field commits on Enter", [value("gravity"), focused()], [7.5, "gravity number"]);
await keys("Tab", "Tab", "Tab", "Enter", "ArrowDown", "Enter");
check("a select opens, moves and chooses", [value("solver"), focused()], ["Runge-Kutta 4", "solver control"]);
await keys("Enter", "ArrowDown", "Escape");
check("Escape closes it without a change", [value("solver"), focused()], ["Runge-Kutta 4", "solver control"]);
await keys("ArrowDown", " ");
check("the space bar checks a checkbox", [value("paused"), focused()], [true, "paused control"]);
await keys("ArrowDown", "ArrowUp");
await sleep(700);
const texts = ui.boxes.map(({ id }) => ui.element(id).props.children);
check("focus shows the tooltip", texts.includes("world.paused"), true);
await keys("t");
check("a letter is a shortcut outside of a field", window.gui.state.theme, 1);
