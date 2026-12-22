// Shared by overlay.js and modal.js, on the demo page. See tools/pageInput.js for the other helpers.
const { ui, tuning, host } = window.gui;
const canvas = document.querySelector("canvas");
const value = name => tuning.settings.find(setting => setting.name === name).value;
const place = (key, across = 0.5) => {
	const { x, y, width, height } = ui.boxes.find(box => ui.element(box.id).key === key).rect;
	return [x + across * width, y + height / 2];
};
