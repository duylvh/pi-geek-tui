import type { Component, OverlayHandle, OverlayOptions, TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { getOriginalTuiMethod, rememberTuiMethodWrapper } from "../performance/tui-proxy-original.js";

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
