import type { Component, OverlayHandle, OverlayOptions, TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { getOriginalTuiMethod, rememberTuiMethodWrapper } from "../performance/tui-proxy-original.js";
import { GEEK_PREFIX_WIDTH } from "../presentation/geek-rows.js";
import { PAD, panelRow, unframeBox } from "./panel-rows.js";

/** What the owner hands the pane in a frame it rendered: the pane's rows, the render width and the row count of the editor zone under it. */
export type PaneFrame = { rows: string[]; width: number; bodyRows: number };

type LayoutBox = { component: unknown; rect: { x: number; y: number; width: number; height: number }; children: LayoutBox[]; scrollView?: unknown };
type Layout = { root?: LayoutBox; height: number };

const CONTENT_FRAMES = Symbol.for("pi-geek-tui.float-pane.content-frames");
const COUNTING = Symbol.for("pi-geek-tui.float-pane.counting");

/**
 * Counts the frames that render components. Pi (>= 1.6) paints view-only frames (scroll, selection) from the last
 * frame's output without calling render(), so the owner hands no new frame and its last one still holds.
 */
function countContentFrames(tui: any): void {
	if (tui[COUNTING]) return;
	tui[COUNTING] = true;
	const baseDoRender = getOriginalTuiMethod(tui, "doRender");
	const countingDoRender = function (this: any, ...args: unknown[]): unknown {
		if (this.contentChanged !== false) this[CONTENT_FRAMES] = (this[CONTENT_FRAMES] ?? 0) + 1;
		return baseDoRender.call(this, ...args);
	};
	tui.doRender = countingDoRender;
	rememberTuiMethodWrapper(tui, "doRender", countingDoRender);
}

function findBox(box: LayoutBox, matches: (box: LayoutBox) => boolean): LayoutBox | undefined {
	if (matches(box)) return box;
	if (box.scrollView) return undefined;
	for (const child of box.children) {
		const found = findBox(child, matches);
		if (found) return found;
	}
	return undefined;
}

/** The layout box drawing `editor`: its own, or else the container it is the child of (Pi's editor slot). */
export function findEditorBox(root: LayoutBox, editor: object): LayoutBox | undefined {
	return (
		findBox(root, (box) => box.component === editor) ??
		findBox(root, (box) => {
			const children = (box.component as { children?: unknown }).children;
			return Array.isArray(children) && children.includes(editor);
		})
	);
}

/**
 * `base` moved onto the rows right above `editor`'s slot, from the previous frame's layout (overlays composite
 * before Pi stores this frame's): the slot's column and width, the zone's rows and whatever sits below it left
 * free. Pi re-reads the options on every composite, so the getters follow the layout. Without a layout (regular
 * mode, the frame after a resize) `base` applies untouched. `slotRows` overrides the zone height with this
 * frame's fresh count.
 */
export function anchoredOptions(tui: any, editor: object, base: OverlayOptions, slotRows?: () => number | undefined): OverlayOptions {
	let seen: { layout: Layout | undefined | null; found: { box: LayoutBox; below: number } | undefined } = { layout: null, found: undefined };
	const anchor = () => {
		const layout = tui.currentLayout as Layout | undefined;
		if (seen.layout === layout) return seen.found;
		const box = layout?.root ? findEditorBox(layout.root, editor) : undefined;
		const found = box && layout ? { box, below: Math.max(0, layout.height - (box.rect.y + box.rect.height)) } : undefined;
		seen = { layout, found };
		return found;
	};
	return {
		...base,
		get anchor() { return anchor() ? "bottom-left" : base.anchor; },
		get col() { return anchor()?.box.rect.x ?? base.col; },
		get width() { return anchor()?.box.rect.width ?? base.width; },
		get margin() {
			const found = anchor();
			return found ? { bottom: (slotRows?.() ?? found.box.rect.height) + found.below } : base.margin;
		},
	};
}

/**
 * Fullscreen floating pane: a non-capturing overlay on the transcript rows right above the editor's head row, so
 * opening it neither grows the editor nor moves the transcript. The pane exists only while its owner hands it
 * a frame in every content frame. Without one (menu closed, editor replaced or covered by a selector) it
 * removes itself: Pi refuses to switch TUI mode while any overlay entry exists, hidden or not.
 */
export class FloatPane implements Component {
	private handle: OverlayHandle | undefined;
	private frame: PaneFrame | undefined;
	private frameId: number | undefined;
	private readonly base: OverlayOptions = { nonCapturing: true, anchor: "bottom-left", maxHeight: "100%" };
	private readonly options: OverlayOptions;

	constructor(
		private readonly tui: any,
		editor: object,
		private readonly onMouse?: (event: TuiMouseEvent) => TuiMouseEventResult | undefined,
	) {
		this.options = anchoredOptions(tui, editor, this.base, () => this.frame?.bodyRows);
	}

	/** Called by the owner's render in every fullscreen frame: the rows to show, or undefined once it closed. */
	show(frame: PaneFrame | undefined): void {
		if (!frame) return this.close();
		countContentFrames(this.tui);
		this.frame = frame;
		this.frameId = this.tui[CONTENT_FRAMES];
		Object.assign(this.base, { col: 0, width: frame.width, margin: { bottom: frame.bodyRows } });
		this.handle ??= this.tui.showOverlay(this, this.options);
	}

	render(): string[] {
		const frame = this.frameId === this.tui[CONTENT_FRAMES] ? this.frame : undefined;
		if (!frame) {
			this.close();
			return [];
		}
		return frame.rows;
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		return this.onMouse?.(event);
	}

	invalidate(): void {}

	private close(): void {
		this.handle?.hide();
		this.handle = undefined;
		this.frame = undefined;
	}
}

const OVERLAY_PATCHED = Symbol.for("pi-geek-tui.float-pane.overlay-patched");
const RESTYLED = Symbol.for("pi-geek-tui.float-pane.restyled");

/** Centered, focus-taking, no explicit position: an extension's modal dialog, not a floating window or viewer. */
function isModal(options: OverlayOptions | undefined): boolean {
	return !options?.nonCapturing && (options?.anchor === undefined || options.anchor === "center") && options?.row === undefined && options?.col === undefined;
}

/**
 * Draws an overlay component as the geek panel: its own render at the padded inner width, a self-drawn box turned
 * into panel rows, 3 blank prefix cells on the left. Instance overrides, not a Proxy: classes may use #private fields.
 */
function restyleAsPanel(component: any): void {
	if (component[RESTYLED] || typeof component.render !== "function") return;
	component[RESTYLED] = true;
	const render = component.render.bind(component);
	const handleMouse = typeof component.handleMouse === "function" ? component.handleMouse.bind(component) : undefined;
	const inset = GEEK_PREFIX_WIDTH + PAD;
	component.render = (width: number): string[] => {
		if (width <= GEEK_PREFIX_WIDTH + 2 * PAD) return render(width);
		const prefix = " ".repeat(GEEK_PREFIX_WIDTH);
		return unframeBox(render(width - GEEK_PREFIX_WIDTH - 2 * PAD)).map((row) => prefix + panelRow(row, width - GEEK_PREFIX_WIDTH));
	};
	if (handleMouse) {
		component.handleMouse = (event: TuiMouseEvent): TuiMouseEventResult | undefined => {
			const width = event.width - inset - PAD;
			const x = event.x - inset;
			return x < 0 || x >= width ? undefined : handleMouse({ ...event, x, width });
		};
	}
}

/** Rows an extension panel may take: half the terminal (at least 12), never more than the rows above the editor zone. */
export function overlayRowBudget(terminalRows: number, rowsAbove: number): number {
	return Math.max(1, Math.min(Math.max(12, Math.floor(terminalRows / 2)), rowsAbove));
}

function boundProperty(target: any, property: string | symbol): unknown {
	const value = Reflect.get(target, property, target);
	return typeof value === "function" ? value.bind(target) : value;
}

/**
 * `tui` for a factory whose component sizes itself from `tui.terminal.rows`: the same object, except `rows` reads
 * `budget()` while that returns a number. Methods are bound to the real TUI (it has no #private fields).
 */
function withRowBudget(tui: any, budget: () => number | undefined): any {
	if (!tui?.terminal) return tui;
	const terminal = new Proxy(tui.terminal, { get: (target, property) => (property === "rows" ? (budget() ?? target.rows) : boundProperty(target, property)) });
	return new Proxy(tui, { get: (target, property) => (property === "terminal" ? terminal : boundProperty(target, property)) });
}

/**
 * Extension overlays that Pi would draw as a centered bordered box (`ctx.ui.custom(…, { overlay: true })`) float
 * as the same panel as the slash menu in fullscreen. Overlays anchored elsewhere or at an explicit position stay as the
 * extension made them. Must be installed before an extension opens one.
 */
export function installExtensionOverlayPane(InteractiveModeClass: any): void {
	const proto = InteractiveModeClass?.prototype;
	if (!proto || proto[OVERLAY_PATCHED] || typeof proto.showExtensionCustom !== "function") return;
	proto[OVERLAY_PATCHED] = true;
	const base = proto.showExtensionCustom;
	proto.showExtensionCustom = function patchedShowExtensionCustom(this: any, factory: any, options: any): unknown {
		if (!options?.overlay) return base.call(this, factory, options);
		let component: any;
		let anchored: OverlayOptions | undefined;
		const rowBudget = (): number | undefined => {
			const rows = Number(this.ui?.terminal?.rows);
			if (!anchored || !(rows > 0)) return undefined;
			const below = anchored.anchor === "bottom-left" ? ((anchored.margin as { bottom?: number } | undefined)?.bottom ?? 0) : 0;
			return overlayRowBudget(rows, rows - below);
		};
		const captured = (tui: unknown, ...args: unknown[]) => Promise.resolve(factory(withRowBudget(tui, rowBudget), ...args)).then((made) => (component = made));
		const overlayOptions = (): OverlayOptions | undefined => {
			const given = options.overlayOptions;
			const resolved: OverlayOptions | undefined = given ? (typeof given === "function" ? given() : given) : component?.width ? { width: component.width } : undefined;
			if (this.ui?.mode !== "fullscreen" || !component || !isModal(resolved)) {
				anchored = undefined;
				return resolved;
			}
			restyleAsPanel(component);
			return (anchored = anchoredOptions(this.ui, this.editorContainer, { ...resolved, maxHeight: resolved?.maxHeight ?? "100%" }));
		};
		return base.call(this, captured, { ...options, overlayOptions });
	};
}
