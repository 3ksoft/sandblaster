import { expect, test } from "bun:test";
import { initialState, panelBoxes, pointer, PanelState } from "../examples/panel.js";
import { panelData } from "../examples/styles.js";

const measure = (str: string, size: number) => ({ width:str.length*size*0.6, height:size });
const boxes = panelBoxes(panelData,760,500,measure,initialState());
const middle = (r: typeof boxes.panel) => ({ x: r.x+r.width/2, y: r.y+r.height/2 });

test("the fixture recenters its hit regions in logical pixels", () => {
	const small = panelBoxes(panelData,560,400,measure,initialState());
	expect(middle(small.panel)).toEqual({ x:280, y:200 });
	for (const r of ["apply","reset","theme","slider"] as const) {
		expect(small[r].x).toBe(boxes[r].x-100);
		expect(small[r].y).toBe(boxes[r].y-50);
	}
});

test("the slider and buttons follow the card when space gets tight", () => {
	const narrow = panelBoxes(panelData,400,400,measure,initialState());
	expect(narrow.panel.width).toBe(336);
	expect(narrow.slider.width).toBe(boxes.slider.width-48);
	expect(narrow.apply.x+narrow.apply.width).toBe(narrow.slider.x+narrow.slider.width);
	const state = initialState();
	pointer(state,narrow,"down",middle(narrow.slider));
	expect(state.draft).toBe(10);
});

test("dragging clamps the draft, apply commits it and reset edits the draft", () => {
	const state = initialState();
	pointer(state,boxes,"down",middle(boxes.slider));
	expect(state.draft).toBe(10);
	pointer(state,boxes,"move",{ x:0, y:0 });
	expect(state.draft).toBe(0);
	pointer(state,boxes,"up",{ x:750, y:0 });
	expect(state.draft).toBe(20);
	expect(state.applied).toBe(9.8);
	for (const r of [boxes.apply,boxes.reset]) {
		pointer(state,boxes,"down",middle(r));
		pointer(state,boxes,"up",middle(r));
	}
	expect(PanelState.assert(state)).toMatchObject({ draft:9.8, applied:20, pressed:null });
});

test("a button requires press and release on the same target without cancellation", () => {
	const state = initialState();
	pointer(state,boxes,"down",middle(boxes.reset));
	pointer(state,boxes,"up",middle(boxes.theme));
	expect(state.theme).toBe(0);
	pointer(state,boxes,"down",middle(boxes.theme));
	pointer(state,boxes,"cancel",middle(boxes.theme));
	pointer(state,boxes,"up",middle(boxes.theme));
	expect(state.theme).toBe(0);
	pointer(state,boxes,"down",middle(boxes.theme));
	pointer(state,boxes,"up",middle(boxes.theme));
	expect(state.theme).toBe(1);
});
