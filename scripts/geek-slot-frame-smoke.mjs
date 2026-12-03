#!/usr/bin/env node
/**
 * Editor slot frame: every selector/dialog Pi puts in the editor slot (real Pi components, swapped in by
 * Pi's real InteractiveMode.setCustomEditorComponent) is shown as the slash-style panel: exactly `width`
 * cells behind the blank rail prefix, header + capped/windowed body + hint, our head row underneath,
 * the selected row always visible, breadcrumb on submenu push/pop. Our own editor passes through.
 */
import { rmSync } from "node:fs";
import { visibleWidth } from "@earendil-works/pi-tui";
import { buildSmoke } from "./smoke-build.mjs";

const built = buildSmoke("geek-slot-frame-smoke", ["editor/slot-frame.ts"]);
const { installEditorSlotFrame, OWN_EDITOR_ROWS } = await built.importBuilt("editor/slot-frame.js");
const { GEEK_PREFIX_WIDTH: P } = await built.importBuilt("presentation/geek-rows.js");
const core = await import("@earendil-works/pi-coding-agent");
core.initTheme("dark");
const corePiTui = new URL("../node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-tui/dist/index.js", import.meta.url).href;
const { Container, Text } = await import(corePiTui).catch(() => import("@earendil-works/pi-tui"));

// APC too: Pi 1.5 wraps the fake cursor in `\x1b_pi:fc\x07`…`\x1b_pi:/fc\x07`, invisible on screen.
const strip = (text) => String(text).replace(/\x1b\][^\x07]*\x07|\x1b_[^\x07]*\x07/g, "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
const failures = [];
const expect = (name, condition, detail = "") => { if (!condition) failures.push(`${name}${detail ? `: ${detail}` : ""}`); };

const HEAD = (width) => "      • bean@proj".padEnd(width);
const FOOT = (width) => ["─".repeat(width), "  statusline".padEnd(width)];
let editorClicks = 0;
class OwnEditor { handleMouse() { editorClicks++; return { handled: true, focus: true }; } render(width) { return [HEAD(width), "        › input".padEnd(width), ...FOOT(width)]; } renderChrome(width) { return [HEAD(width), ...FOOT(width)]; } setText() {} getText() { return ""; } }
OwnEditor.prototype[OWN_EDITOR_ROWS] = true;
installEditorSlotFrame(core.InteractiveMode);
const mode = {
	editorContainer: new Container(),
	editor: new OwnEditor(),
	defaultEditor: { onSubmit() {}, onChange() {}, getPaddingX: () => 0, actionHandlers: new Map() },
	ui: { setFocus() {}, requestRender() {}, terminal: { rows: 24 } },
	keybindings: {},
	extensionDialogs: [],
	disposeActiveSelector() {}, // Pi 1.x setCustomEditorComponent closes an open selector first
	extensionDialogs: [], // Pi 1.5 setCustomEditorComponent keeps the slot while an extension dialog is open
};
core.InteractiveMode.prototype.setCustomEditorComponent.call(mode, () => mode.editor);
const container = mode.editorContainer;
expect("own editor passes through untouched", container.render(80).length === 4 && container.render(80)[1].includes("› input"));

const swapIn = (component) => { container.clear(); container.addChild(component); };
const render = (width, rows = 24) => { mode.ui.terminal.rows = rows; return container.render(width); };
const long = "a very long option text that goes on and on and on for far more than any terminal width could ever hold ".repeat(2);
const options = Array.from({ length: 30 }, (_, i) => `option ${i + 1}`);

// --- real Pi selectors at several widths: exact width, prefix, no strokes, header + hint, head under the panel
const selectors = {
	extSelect: () => new core.ExtensionSelectorComponent("Pick " + long, [long, "short", "Another " + long], () => {}, () => {}),
	extInput: () => new core.ExtensionInputComponent("Enter value " + long, undefined, () => {}, () => {}),
	theme: () => new core.ThemeSelectorComponent("dark", () => {}, () => {}, () => {}),
	thinking: () => new core.ThinkingSelectorComponent("high", ["off", "low", "high"], () => {}, () => {}),
	userMsg: () => new core.UserMessageSelectorComponent([{ id: "1", text: long, timestamp: "2026-01-01" }], () => {}, () => {}),
	manyOptions: () => new core.ExtensionSelectorComponent("Many", options, () => {}, () => {}),
};
for (const width of [112, 62, 30]) {
	for (const [name, make] of Object.entries(selectors)) {
		swapIn(make());
		const all = render(width);
		const rows = all.slice(0, -3); // the panel; the last 3 rows are our head + footer chrome
		expect(`${name}@${width}: every panel row exactly ${width} cells`, rows.every((row) => visibleWidth(row) === width), JSON.stringify(rows.map(visibleWidth)));
		expect(`${name}@${width}: blank prefix cells`, rows.every((row) => strip(row).slice(0, P).trim() === ""));
		expect(`${name}@${width}: first and last panel cell of every row is a bg-only space`, rows.every((row) => row.slice(P).startsWith("\x1b[48;2;") && strip(row)[P] === " " && strip(row).at(-1) === " "), JSON.stringify(rows.map((row) => [strip(row)[P], strip(row).at(-1)])));
		expect(`${name}@${width}: no stock border strokes`, !rows.some((row) => /─{3,}/.test(strip(row))));
		expect(`${name}@${width}: head + footer stay under the panel`, strip(all[all.length - 3]).startsWith("      • bean@proj") && strip(all[all.length - 1]).includes("statusline"), JSON.stringify(all.slice(-3).map(strip)));
		if (name === "extInput") {
			// No list marker: the wrapped prompt is never cut down to the cap, so the input field under it stays visible.
			expect(`${name}@${width}: input field shown, everything fits the terminal`, rows.some((row) => strip(row).slice(P).trim() === ">") && all.length <= 24, JSON.stringify(all.map(strip)));
		} else if (width >= 62) {
			// (a 30-cell panel wraps Pi's own static intro text over more rows; the window itself is owned by the list loop below)
			expect(`${name}@${width}: panel within the slash menu's height (header + 5 items + hint, one detail row)`, rows.length <= 1 + 5 + 1 + 1, String(rows.length));
		}
	}
}

// --- cap + windowing: 30 options never exceed the cap, and ↑↓ scrolling keeps the selection visible
swapIn(selectors.manyOptions());
const list = container.children[0];
for (const step of [0, 1, 7, 15, 29, 12, 0]) {
	while ((list.selectedIndex ?? 0) < step) list.handleInput("\x1b[B");
	while ((list.selectedIndex ?? 0) > step) list.handleInput("\x1b[A");
	const rows = render(80).map(strip);
	expect(`selected option ${step + 1} stays visible and marked`, rows.some((row) => row.slice(P).trimStart().startsWith(`› option ${step + 1}`)), JSON.stringify(rows));
	expect(`window cap holds at option ${step + 1}`, rows.length - 3 === 1 + 5 + 1, String(rows.length));
}
expect("window height ignores the terminal height", render(80, 60).length === render(80, 24).length);
mode.defaultEditor.getAutocompleteMaxVisible = () => 8;
expect("window height follows Pi's autocomplete max visible", render(80).length === render(80, 24).length && render(80).length - 3 === 1 + 8 + 1, String(render(80).length));
mode.defaultEditor.getAutocompleteMaxVisible = () => 1;
expect("window height never drops under 3 rows", render(80).length - 3 === 1 + 3 + 1, String(render(80).length));
delete mode.defaultEditor.getAutocompleteMaxVisible;
expect("a tiny terminal still keeps the panel and chrome on screen", render(80, 10).length <= 10, String(render(80, 10).length));
expect("selected row sits on the panelSel surface", render(80).some((row) => row.includes("48;2;32;31;27m") && strip(row).includes("› option")));

// --- /resume: Pi's SessionSelector windows its own list and marks the cursor `› `; the item Enter would open is always
// shown, marked, on panelSel, and the window follows it (↓ ×5/×20/×60, ↑ back, filter).
const sessions = Array.from({ length: 70 }, (_, i) => ({ path: `/s/${i}.jsonl`, id: `id${i}`, cwd: "/p", name: undefined, firstMessage: `session number ${i + 1}`, allMessagesText: `session number ${i + 1}`, messageCount: 2, created: new Date(2026, 0, 1), modified: new Date(2026, 0, 1, 0, 70 - i) }));
const resume = new core.SessionSelectorComponent(async () => sessions, async () => sessions, () => {}, () => {}, () => {}, () => {}, {});
swapIn(resume);
await new Promise((resolve) => setTimeout(resolve, 20));
const sessionList = resume.sessionList;
const showsSelected = (label, rows) => {
	const want = sessionList.filteredSessions[sessionList.selectedIndex].session.firstMessage;
	const hit = rows.find((row) => strip(row).slice(P).trimStart().startsWith(`› ${want} `));
	expect(`resume ${label}: selected "${want}" visible, marked and on panelSel`, hit !== undefined && hit.includes("48;2;32;31;27m"), JSON.stringify(rows.map(strip)));
	expect(`resume ${label}: within the cap`, rows.length - 3 <= 1 + 1 + 8 + 1 + 1 + 1, String(rows.length));
};
for (const [label, keys] of [["start", ""], ["↓×5", "\x1b[B".repeat(5)], ["↓×20", "\x1b[B".repeat(15)], ["↓×60", "\x1b[B".repeat(40)], ["↑×30", "\x1b[A".repeat(30)]]) {
	for (const key of keys.match(/\x1b\[[AB]/g) ?? []) resume.handleInput(key);
	for (const rows of [24, 70]) showsSelected(`${label}@${rows} rows`, render(100, rows));
}
for (const ch of "number 4") resume.handleInput(ch);
resume.handleInput("\x1b[B");
showsSelected("filtered", render(100, 40));

// --- header: crumb from the component, i/N counter, Pi's hint row kept, default hint otherwise
swapIn(selectors.thinking());
const thinkingRows = render(80).map(strip);
expect("header shows the selector's own title (Pi 1.x selectors carry one)", new RegExp(`^ {${P}} Thinking Level\\b`).test(thinkingRows[0]), thinkingRows[0]);
const thinkingPanel = thinkingRows.slice(0, -3);
expect("a hint row closes the panel", /esc|enter|select/i.test(thinkingPanel[thinkingPanel.length - 1]), thinkingPanel[thinkingPanel.length - 1]);

// --- breadcrumb: a submenu title pushes a level (left-truncated when long), the root title pops back
class FakeSettings extends Container {}
const settings = new FakeSettings();
const state = { title: undefined };
settings.render = () => [
	...(state.title ? [` ${state.title}`, ""] : []),
	"> ",
	"",
	"\x1b[36m→ \x1b[39mAuto-compact    true",
	"  Block images    false",
	"  (1/2)",
	"",
	"  Type to search · Enter/Space to change · Esc to cancel",
];
swapIn(settings);
const headerOf = () => strip(render(80)[0]).trimEnd();
expect("depth 1 header = component name", new RegExp(`^ {${P}} fake settings`).test(headerOf()), headerOf());
state.title = "Per-Model Thinking Level";
expect("depth 2 pushes a crumb", headerOf().includes("fake settings › Per-Model Thinking Level"), headerOf());
state.title = "Select thinking level";
expect("depth 3 pushes another", headerOf().includes("› Per-Model Thinking Level › Select thinking level"), headerOf());
state.title = "Per-Model Thinking Level";
expect("Esc pops exactly one level", headerOf().includes("Per-Model Thinking Level") && !headerOf().includes("Select thinking level"), headerOf());
state.title = undefined;
expect("Esc back to the root list", !headerOf().includes("›") && headerOf().includes("fake settings"), headerOf());
state.title = "A very long submenu title that keeps going";
const narrow = strip(render(40)[0]).trimEnd();
expect("long crumbs truncate from the LEFT with an ellipsis", narrow.includes("…") && narrow.includes("keeps going") && visibleWidth(render(40)[0]) === 40, narrow);
state.title = undefined;
expect("counter `1/2` goes to the right of the header", /1\/2 *$/.test(headerOf()), headerOf());
expect("search input row kept, detail/blank rows dropped", render(80).map(strip).some((row) => row.slice(P).trim().startsWith(">")));

// --- self-framed form (SuPi ask-user): a rounded box with a │ around every interior row, blanks included. Unframed like an
// extension overlay: the title row, then every interior row 1:1 behind one cell of panel padding (blanks are content, none
// is folded into a hint and truncated), side glyphs as spaces, no bottom border.
const accent = (text) => `\x1b[38;2;120;180;255m${text}\x1b[39m`;
const formLines = ["", "Which deployment target?", "", ...Array.from({ length: 10 }, (_, i) => `${i === 0 ? "→" : " "} ${i + 1}. Target ${i + 1}`), "", "Enter select · Esc cancel"];
class SelfFramedForm {
	render(width) {
		const inner = width - 2;
		const side = accent("│");
		return [accent(`╭── Deploy ${"─".repeat(inner - 11)}╮`), ...formLines.map((line) => `${side}${` ${line}`.padEnd(inner)}${side}`), accent(`╰${"─".repeat(inner)}╯`)];
	}
}
for (const width of [40, 100]) {
	const form = new SelfFramedForm();
	swapIn(form);
	const all = render(width, 40);
	const rows = all.slice(0, -3);
	const raw = form.render(width - P - 2).map(strip);
	const want = raw.slice(1, -1).map((row) => `  ${row.slice(1, -1)}  `);
	const got = rows.map((row) => strip(row).slice(P));
	expect(`form@${width}: title row, then every form row in order behind one cell of panel padding, no box glyphs`, got[0].trim() === "Deploy" && got.length === want.length + 1 && JSON.stringify(got.slice(1)) === JSON.stringify(want) && !rows.some((row) => /[╭╮╰╯│]/.test(strip(row))), JSON.stringify({ got, want }));
	expect(`form@${width}: question and late option visible`, rows.some((row) => strip(row).includes("Which deployment target?")) && rows.some((row) => strip(row).includes("10. Target 10")), JSON.stringify(got));
	expect(`form@${width}: every row exactly ${width} cells`, rows.every((row) => visibleWidth(row) === width), JSON.stringify(rows.map(visibleWidth)));
	expect(`form@${width}: head + footer stay directly under the last form row`, strip(rows.at(-1)).includes("Esc cancel") && strip(all.at(-3)).startsWith("      • bean@proj") && strip(all.at(-1)).includes("statusline"), JSON.stringify(all.slice(-4).map(strip)));
	expect(`form@${width}: repeated render is stable`, JSON.stringify(render(width, 40)) === JSON.stringify(all));
}

// --- a picker with an intro sentence above its search input and a fixed window (Pi's model picker): the intro is not a
// list row, so the window still shows the slash menu's item count, and the intro stays above the input
class FixedPicker extends Container {}
const picker = new FixedPicker();
picker.render = () => [
	"─".repeat(40),
	" Model",
	"",
	" Only showing models from configured providers.",
	" > ",
	"",
	...Array.from({ length: 20 }, (_, i) => `${i === 0 ? "→" : " "} model-${i + 1}`),
	" (1/20)",
	"  Model Name: One",
	"",
	" Enter select · Escape cancel",
	"─".repeat(40),
];
swapIn(picker);
const pickerRows = render(80, 40).map(strip).slice(0, -3);
expect("fixed picker: intro above the input, then exactly 5 items from the first", pickerRows.findIndex((row) => row.includes("Only showing")) < pickerRows.findIndex((row) => row.trim() === ">") && pickerRows.filter((row) => /model-\d+/.test(row)).length === 5 && pickerRows.some((row) => row.includes("› model-1")), JSON.stringify(pickerRows));

// --- an extension's own dialog (rows as pi-askuserquestion draws them: `>` cursor, descriptions, a last free-text option):
// no Pi list to shrink and no marker we know, so nothing may be cut while it fits on screen, and it never pushes the footer off.
class FakeDialog extends Container {}
const dialog = new FakeDialog();
dialog.render = (width) => [
	"─".repeat(width),
	" Which approach should we take for the cache layer?",
	"",
	...["Redis", "In-memory LRU", "SQLite", "No cache"].flatMap((label, i) => [`${i === 0 ? ">" : " "}   ${i + 1}. ${label}`, `     description of ${label}`]),
	"    5. Type your own answer...",
	"",
	" ↑↓ navigate · Enter select · Esc cancel",
	"─".repeat(width),
];
swapIn(dialog);
const dialogRows = render(100, 45).map(strip);
expect("extension dialog: last option shown", dialogRows.some((row) => row.includes("5. Type your own answer...")), JSON.stringify(dialogRows));
expect("extension dialog: every option shown", ["Redis", "In-memory LRU", "SQLite", "No cache"].every((label) => dialogRows.some((row) => row.includes(`. ${label}`))), JSON.stringify(dialogRows));
for (const height of [45, 14, 10]) expect(`extension dialog @${height} rows: panel + chrome fit the terminal`, render(100, height).length <= height, String(render(100, height).length));

// --- Esc path: back to our editor, rows unframed again
swapIn(new OwnEditor());
expect("Esc path: back to the editor", render(80).length === 4 && render(80)[1].includes("› input"));

// --- /reload: Pi resets to its default editor and shows a passive box (borders, spacers, one text row). It is a notice,
// not a picker: plain text behind the rail between our last head row and footer, no panel header or hint.
const ownEditor = mode.editor;
mode.editor = mode.defaultEditor;
const reloadBox = new Container();
reloadBox.addChild(new Text("─".repeat(40), 0, 0));
reloadBox.addChild(new Text("", 0, 0));
reloadBox.addChild(new Text("Reloading keybindings, extensions, skills, prompts, themes, and context files...", 1, 0));
reloadBox.addChild(new Text("", 0, 0));
reloadBox.addChild(new Text("─".repeat(40), 0, 0));
swapIn(reloadBox);
const reloadRows = render(120).map(strip);
expect("reload notice replaces only the input row", reloadRows.length === 4 && reloadRows[0].startsWith("      • bean@proj") && reloadRows[3].includes("statusline"), JSON.stringify(reloadRows));
expect("reload notice text sits behind the rail prefix", reloadRows[1].slice(0, P).trim() === "" && reloadRows[1].includes("Reloading keybindings"), JSON.stringify(reloadRows));
expect("reload notice gets no panel header or hint", !reloadRows.some((row) => /container|esc back|↑↓/.test(row)), JSON.stringify(reloadRows));
mode.editor = ownEditor;
swapIn(new OwnEditor());

// --- mouse: a click on a panel must not reach the editor the panel replaced (it would take focus from the dialog)
const click = (y, height) => container.handleMouse({ type: "click", button: "left", x: 10, y, width: 80, height, screenX: 10, screenY: y });
editorClicks = 0;
expect("mouse: a click on our editor reaches it", click(1, 4)?.focus === true && editorClicks === 1, `${editorClicks} clicks`);
swapIn(dialog);
const panelHeight = render(80).length;
for (let y = 0; y < panelHeight; y++) click(y, panelHeight);
expect("mouse: a click on a dialog panel never reaches the hidden editor", editorClicks === 1, `${editorClicks - 1} clicks leaked`);
swapIn(new OwnEditor());
render(80);

// --- fullscreen (Pi's real alt-screen renderer): the panel floats over the transcript rows right above the editor zone,
// the zone keeps its own rows (head, input, footer), and nothing else on the screen moves
{
	const { TuiAltScreen, VStack, ScrollView } = await import("@earendil-works/pi-tui");
	const terminal = { columns: 100, rows: 30, write() {}, hideCursor() {}, showCursor() {}, start() {}, stop() {} };
	const tui = new TuiAltScreen(terminal, false);
	tui.altScreenActive = true;
	const fsMode = { ...mode, editorContainer: new Container(), editor: new OwnEditor(), ui: tui };
	core.InteractiveMode.prototype.setCustomEditorComponent.call(fsMode, () => fsMode.editor);
	const slot = fsMode.editorContainer;
	const swap = (component) => { slot.clear(); slot.addChild(component); };
	swap(fsMode.editor);
	const transcript = { render: () => Array.from({ length: 60 }, (_, i) => `message ${i}`), invalidate() {} };
	tui.setLayoutRoot(new VStack([
		{ component: new ScrollView(transcript, { follow: "end", primary: true }), basis: 0, grow: 1, shrink: 1, minSize: 1 },
		{ component: slot, shrink: 1, minSize: 3 },
		{ component: { render: () => ["row below the editor"], invalidate() {} }, shrink: 1, minSize: 0 },
	]));
	const screen = (frame = () => tui.renderNow()) => {
		frame();
		return tui.getScreenLines().map((line) => strip(line));
	};
	const closed = screen();
	const head = closed.findIndex((row) => row.startsWith("      • bean@proj"));
	swap(selectors.thinking());
	screen();
	const open = screen();
	const panelRows = open.filter((row, i) => row !== closed[i]);
	const top = open.findIndex((row, i) => row !== closed[i]);
	expect("fullscreen selector: head, input, footer and the row below keep their rows", JSON.stringify(open.slice(head)) === JSON.stringify(closed.slice(head)), JSON.stringify(open.slice(head)));
	expect("fullscreen selector: the panel sits right above the head row", top >= 0 && top + panelRows.length === head, JSON.stringify({ top, head, panelRows: panelRows.length }));
	expect("fullscreen selector: the panel starts at col 0 behind the blank prefix with the selector's header", open[top].slice(0, P).trim() === "" && open[top].includes("Thinking Level"), JSON.stringify(open[top]));
	expect("fullscreen selector: a view-only frame keeps the panel", JSON.stringify(screen(() => { tui.renderNow(); tui.doRender(); })) === JSON.stringify(open));
	expect("fullscreen selector: a click on the panel never reaches the editor", (() => { const before = editorClicks; tui.handleTerminalInput(`\x1b[<0;20;${top + 2}M`); tui.handleTerminalInput(`\x1b[<0;20;${top + 2}m`); return editorClicks === before; })());
	swap(fsMode.editor);
	expect("fullscreen selector: closing it restores the exact closed screen and removes the overlay", JSON.stringify(screen()) === JSON.stringify(closed) && !tui.hasOverlayEntries, JSON.stringify(screen().slice(top, head)));
	const reload = new Container();
	reload.addChild(new Text("Reloading keybindings...", 1, 0));
	fsMode.editor = fsMode.defaultEditor;
	swap(reload);
	const notice = screen();
	expect("fullscreen notice: stays in the zone and floats no panel", notice.some((row) => row.includes("Reloading keybindings")) && !tui.hasOverlayEntries, JSON.stringify(notice.slice(-6)));
}

swapIn(selectors.theme());
console.log(render(70).map(strip).join("\n"));
swapIn(selectors.manyOptions());
console.log(render(70).map(strip).join("\n"));
rmSync(built.workDir, { recursive: true, force: true });
if (failures.length) {
	console.error(`geek slot frame smoke FAILED (${failures.length}):\n- ${failures.join("\n- ")}`);
	process.exit(1);
}
console.log("geek slot frame smoke ok");
