#!/usr/bin/env node
/**
 * Extension overlays as the geek panel (editor/float-pane.ts installExtensionOverlayPane + editor/panel-rows.ts):
 * a centered modal dialog is anchored above the editor slot and drawn as panel rows (self-drawn box unframed, 3 blank
 * prefix cells, panel background); overlays anchored elsewhere, positioned explicitly, non-capturing, or opened
 * outside fullscreen stay exactly as the extension made them. A restyled panel's self-sizing component sees a
 * terminal of half the screen (min 12, never past the rows above the editor); every other overlay sees the real
 * rows. FloatPane's own placement is owned by the editor smokes.
 */
import { rmSync } from "node:fs";
import { visibleWidth } from "@earendil-works/pi-tui";
import { buildSmoke } from "./smoke-build.mjs";

const built = buildSmoke("float-pane-smoke", ["editor/float-pane.ts", "editor/panel-rows.ts"]);
const { installExtensionOverlayPane } = await built.importBuilt("editor/float-pane.js");
const { unframeBox, isBoxFrame } = await built.importBuilt("editor/panel-rows.js");
const { GEEK_PREFIX_WIDTH: P } = await built.importBuilt("presentation/geek-rows.js");
const strip = (text) => String(text).replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
const failures = [];
const expect = (name, condition, detail = "") => { if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`); };
const PANEL_BG = "\x1b[48;2;20;20;20m";

// --- unframeBox: a self-drawn box becomes header + interior rows; everything else passes through
{
	const accent = (text) => `\x1b[38;2;120;180;255m${text}\x1b[39m`;
	const box = [
		accent("╭── MCP Servers ──────╮"),
		`${accent("│")} first row           ${accent("│")}`,
		accent("├──────────────────────┤"),
		`  ${accent("│")} second row          ${accent("│")}`,
		accent("╰──────────────────────╯"),
	];
	const rows = unframeBox(box);
	expect("box: bottom border dropped, every other row kept 1:1", rows.length === 4, JSON.stringify(rows.map(strip)));
	expect("box: top border becomes the title row", strip(rows[0]).trim() === "MCP Servers" && !/[╭╮─]/.test(strip(rows[0])), JSON.stringify(strip(rows[0])));
	expect("box: side glyphs become spaces, columns kept", strip(rows[1]) === "  first row            " && visibleWidth(rows[1]) === visibleWidth(box[1]), JSON.stringify(strip(rows[1])));
	expect("box: ANSI around the glyphs survives", rows[1].startsWith("\x1b[38;2;120;180;255m \x1b[39m"), JSON.stringify(rows[1]));
	expect("box: a rule row is blank", strip(rows[2]).trim() === "");
	expect("box: leading spaces before the left glyph are allowed", strip(rows[3]) === "    second row           ", JSON.stringify(strip(rows[3])));
	expect("box: ┌┐└┘ corners without a title give an empty header", JSON.stringify(unframeBox(["┌────┐", "│ x  │", "└────┘"]).map(strip)) === JSON.stringify(["", "  x   "]));
	const plainRows = ["no box here", "  ─────  ", "│ stray side │"];
	expect("not a box: rows pass through untouched", !isBoxFrame(plainRows) && JSON.stringify(unframeBox(plainRows)) === JSON.stringify(plainRows));
}

// --- the extension-overlay seam against a fake InteractiveMode (Pi's showExtensionCustom resolves the options once, after the factory)
class Dialog {
	#clicks = 0;
	width = 80;
	rendered = [];
	mouse = [];
	render(width) {
		this.rendered.push(width);
		const inner = width - 2;
		return [`╭── Servers ${"─".repeat(inner - 12)}╮`, `│${" row one".padEnd(inner)}│`, `├${"─".repeat(inner)}┤`, `│${" row two".padEnd(inner)}│`, `╰${"─".repeat(inner)}╯`];
	}
	handleMouse(event) { this.#clicks++; this.mouse.push(event); return { handled: true, focus: true }; }
	invalidate() {}
}
class FakeMode {
	constructor(ui, editorContainer) { this.ui = ui; this.editorContainer = editorContainer; }
	showExtensionCustom(factory, options) {
		return Promise.resolve(factory(this.ui, {}, {}, () => {})).then((component) => {
			const resolve = () => (options?.overlayOptions ? (typeof options.overlayOptions === "function" ? options.overlayOptions() : options.overlayOptions) : component.width ? { width: component.width } : undefined);
			this.opened = { component, options: resolve() };
		});
	}
}
installExtensionOverlayPane(FakeMode);
installExtensionOverlayPane(FakeMode);

const editorContainer = { children: [] };
const layoutOf = () => ({ height: 30, root: { component: {}, rect: { x: 0, y: 0, width: 100, height: 30 }, children: [{ component: editorContainer, rect: { x: 4, y: 25, width: 96, height: 4 }, children: [] }] } });
const open = async (options, ui = { mode: "fullscreen", currentLayout: layoutOf() }, component = new Dialog()) => {
	const mode = new FakeMode(ui, editorContainer);
	await mode.showExtensionCustom(() => component, { overlay: true, overlayOptions: options });
	return { ...mode.opened, original: options, ui };
};

{
	const centered = { width: 72, maxHeight: "80%", anchor: "center" };
	for (const options of [centered, { width: 72, maxHeight: "80%" }, undefined]) {
		const { component, options: got } = await open(options);
		const label = JSON.stringify(options);
		expect(`center dialog ${label}: anchored above the editor slot`, got.anchor === "bottom-left" && got.col === 4 && got.width === 96 && got.margin.bottom === 4 + 1, JSON.stringify({ anchor: got.anchor, col: got.col, width: got.width, margin: got.margin }));
		expect(`center dialog ${label}: the extension's maxHeight is kept, the panel stays above the editor otherwise`, got.maxHeight === (options?.maxHeight ?? "100%"));
		const rows = component.render(96);
		expect(`center dialog ${label}: rendered at the inner width`, component.rendered.at(-1) === 96 - P - 2, String(component.rendered.at(-1)));
		expect(`center dialog ${label}: title, two rows, no borders`, rows.length === 4 && strip(rows[0]).trim() === "Servers" && strip(rows[1]).includes("row one") && strip(rows[3]).includes("row two") && !rows.some((row) => /[╭╮╰╯│├┤]/.test(strip(row))), JSON.stringify(rows.map(strip)));
		expect(`center dialog ${label}: every row exactly the width, blank prefix, panel background`, rows.every((row) => visibleWidth(row) === 96 && strip(row).slice(0, P).trim() === "" && row.slice(P).startsWith(PANEL_BG)), JSON.stringify(rows.map((row) => visibleWidth(row))));
	}
	// The options follow the layout Pi stores each frame.
	const ui = { mode: "fullscreen", currentLayout: layoutOf() };
	const { options: live } = await open(centered, ui);
	ui.currentLayout = { height: 30, root: { component: {}, rect: { x: 0, y: 0, width: 80, height: 30 }, children: [{ component: editorContainer, rect: { x: 0, y: 20, width: 80, height: 9 }, children: [] }] } };
	expect("center dialog: options re-read the layout on every composite", live.col === 0 && live.width === 80 && live.margin.bottom === 9 + 1, JSON.stringify({ col: live.col, width: live.width, margin: live.margin }));
}

// --- mouse: x shifted past prefix + padding, width = the inner width, outside the inner area nothing is hit
{
	const { component } = await open({ width: 72 });
	const event = (x, y) => ({ type: "click", button: "left", x, y, width: 96, height: 4, screenX: x + 4, screenY: y });
	expect("mouse: a click in the inner area reaches the dialog shifted left", component.handleMouse(event(P + 1 + 7, 1))?.focus === true && component.mouse[0].x === 7 && component.mouse[0].width === 96 - P - 2 && component.mouse[0].y === 1, JSON.stringify(component.mouse));
	expect("mouse: the prefix and padding cells hit nothing", component.handleMouse(event(0, 1)) === undefined && component.handleMouse(event(P, 1)) === undefined && component.mouse.length === 1);
	expect("mouse: the right padding hits nothing", component.handleMouse(event(95, 1)) === undefined && component.mouse.length === 1);
}

// --- height budget: a component that sizes itself from tui.terminal.rows reads the panel budget once restyled
{
	class SelfSizing {
		seen = [];
		constructor(tui) { this.tui = tui; }
		render(width) {
			this.seen.push(this.tui.terminal.rows);
			this.tui.requestRender();
			return [`╭── Sized ${"─".repeat(width - 11)}╮`, `│${" row".padEnd(width - 2)}│`, `╰${"─".repeat(width - 2)}╯`];
		}
		invalidate() {}
	}
	const sized = async (options, rows, mode = "fullscreen") => {
		const renders = [];
		const ui = { mode, terminal: { rows, columns: 100, write() {} }, currentLayout: layoutOf(), requestRender() { renders.push(this); } };
		const opened = new FakeMode(ui, editorContainer);
		let component;
		await opened.showExtensionCustom((tui) => (component = new SelfSizing(tui)), { overlay: true, overlayOptions: options });
		opened.opened.options.margin; // Pi re-reads the options on every composite
		component.render(96);
		return { seen: component.seen.at(-1), renders, ui, component };
	};
	// the layout's editor slot is 4 rows with 1 below: 5 rows are never available to the panel
	for (const [rows, want] of [[40, 20], [30, 15], [20, 12], [14, 9]]) {
		const got = await sized({ width: 72 }, rows);
		expect(`row budget @${rows} rows: half the screen, min 12, capped by the rows above the editor`, got.seen === want, `${got.seen} vs ${want}`);
	}
	const real = [
		["non-modal overlay", { anchor: "top-left", width: 72 }, "fullscreen"],
		["regular mode", { width: 72 }, "regular"],
	];
	for (const [name, options, mode] of real) expect(`row budget: ${name} sees the real rows`, (await sized(options, 30, mode)).seen === 30);
	const through = await sized({ width: 72 }, 30);
	expect("row budget: tui methods still run on the real TUI", through.renders.length === 1 && through.renders[0] === through.ui);
}

// --- everything else stays exactly as the extension made it
{
	const untouched = [
		["anchored top-left (viewer)", { anchor: "top-left", width: "100%", maxHeight: "100%" }, undefined],
		["explicit row/col (floating window)", { row: 3, col: 10, width: 40 }, undefined],
		["non-capturing", { nonCapturing: true, anchor: "center", width: 30 }, undefined],
		["regular mode (no alt-screen)", { width: 72 }, { mode: "regular" }],
	];
	for (const [name, options, ui] of untouched) {
		const component = new Dialog();
		const opened = await open(options, ui ?? { mode: "fullscreen", currentLayout: layoutOf() }, component);
		const rows = component.render(80);
		expect(`${name}: options are the extension's own object`, opened.options === options, JSON.stringify(opened.options));
		expect(`${name}: the component keeps its own rows`, !Object.hasOwn(component, "render") && strip(rows[0]).startsWith("╭") && component.rendered.at(-1) === 80);
	}
	const bare = await open(undefined, { mode: "fullscreen", currentLayout: undefined });
	expect("no layout yet: falls back to the extension's centered options", bare.options.anchor === undefined && bare.options.width === 80 && bare.options.margin === undefined, JSON.stringify({ anchor: bare.options.anchor, width: bare.options.width }));

	const passthrough = { overlay: false };
	let calledWith;
	class Plain { showExtensionCustom(factory, options) { calledWith = options; } }
	installExtensionOverlayPane(Plain);
	new Plain().showExtensionCustom(() => ({}), passthrough);
	expect("not an overlay: options pass through untouched", calledWith === passthrough);
}

rmSync(built.workDir, { recursive: true, force: true });
if (failures.length) {
	console.error(`float pane smoke FAILED (${failures.length}):\n- ${failures.join("\n- ")}`);
	process.exit(1);
}
console.log("float pane smoke ok");
