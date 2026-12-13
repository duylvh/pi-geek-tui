import { CustomEditor } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { homedir, userInfo } from "node:os";
import { basename } from "node:path";

import { loadConfig } from "../config.js";
import type { FooterTokenUsage } from "../footer-patch.js";
import { GEEK_PREFIX_WIDTH, GEEK_PROMPT as PROMPT, geekHeadContext, geekHeadName, geekRow, geekSplitRow } from "../presentation/geek-rows.js";
import { safeTakeTailToWidth, safeTruncateToWidth, safeVisibleWidth, safeWrapTextWithAnsi } from "../render-budget.js";
import { getGitDiffStat } from "../presentation/git-diff-stat.js";
import { stripAnsi } from "../theme/ansi.js";
import { geekBg, geekFg } from "../theme/geek-palette.js";
import { ImageAttachmentList, pastedImageFilePath, setImageStoreDir, type ImageAttachment } from "./image-attachments.js";
import { getLiveState } from "./live-state.js";
import { FloatPane } from "./float-pane.js";
import { renderSlashMenu, routeSlashMenuMouse, type SlashMenuModel } from "./slash-menu.js";
import { renderStatusline } from "./statusline.js";
import { OWN_EDITOR_ROWS } from "./slot-frame.js";
import { TICK_MS, shimmerWord } from "./shimmer.js";

type ContextUsage = { tokens: number | null; percent: number | null; contextWindow: number };
type ModelInfo = { provider?: string; id?: string; reasoning?: boolean; thinkingLevel?: string };
type BranchInfo = { branch: string };
export interface GeekEditorProviders {
	cwd: string;
	getContextUsage(): ContextUsage | undefined;
	getModelInfo(): ModelInfo | undefined;
	getBranch(): BranchInfo | null;
	getFooterStatus(): string | null;
	getTokenUsage(): FooterTokenUsage | null;
	/** Where pasted images persist: `<session dir>/images`, from the host session manager. */
	imageStoreDir?: string;
}

type HostStatusIndicator = Parameters<CustomEditor["setWorkingStatusIndicator"]>[0];

type SlashItem = { value?: string; label?: string; description?: string };

const MIN_CWD_CELLS = 6;
const INLINE_SLASH_TOKEN = /(?:^|\s)\/[^\s/]*$/;

/**
 * Input text width: after the rail and prompt, minus the last screen column. Pi parks the cursor one cell past a full
 * row, and a cursor block in the edge column looks oversized in terminals that stretch the edge cell's background
 * across the window padding (Rex).
 */
function inputBodyWidth(width: number): number {
	return Math.max(1, width - GEEK_PREFIX_WIDTH - PROMPT.length - 1);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function oneLine(text: string): string {
	return text.replace(/[\r\n]+/g, " ").trim();
}

function firstCodePoint(text: string): string {
	const next = text[Symbol.iterator]().next();
	return next.done ? "" : next.value;
}

function isBorderLine(line: string): boolean {
	const clean = stripAnsi(line).replace(/\s/g, "");
	return clean.replace(/─/g, "").replace(/[↑↓]\s*\d+\s*more/g, "") === "";
}

function findLastBorderIndex(lines: string[]): number {
	for (let i = lines.length - 1; i >= 0; i--) if (isBorderLine(lines[i] ?? "")) return i;
	return -1;
}

function username(): string {
	try {
		return userInfo().username || process.env.USER || "user";
	} catch {
		return process.env.USER || process.env.LOGNAME || "user";
	}
}

function displayCwd(cwd: string): string {
	const home = homedir().replace(/\\/g, "/");
	const normalized = (cwd || process.cwd()).replace(/\\/g, "/");
	return normalized === home || normalized.startsWith(`${home}/`) ? `~${normalized.slice(home.length)}` : normalized;
}

/** Accent `[Image #N]` tokens (ANSI only, width unchanged); a token split by the cursor stays plain. */
function colorImageTokens(text: string): string {
	return text.includes("[Image #") ? text.replace(/\[Image #\d+\]/g, (token) => geekFg("accent", token)) : text;
}

export class GeekEditor extends CustomEditor {
	private ticker: ReturnType<typeof setInterval> | undefined;
	/** Last render, top to bottom: in-flow menu rows (its item rows), head, input, Pi's own autocomplete rows, footer; `slash` while the menu is open anywhere. */
	private mouseRows = { menu: 0, items: 0, input: 0, autocomplete: 0, slash: false };
	/** Fullscreen only: the menu (slash commands, file completion) floats over the transcript instead of taking editor rows. */
	private slashPane: FloatPane | undefined;
	private slashPaneItems = 0;
	/** The autocomplete list last drawn as the slash menu; while Pi still holds it after the text left slash context, its rows stay hidden. */
	private menuList: unknown;
	private readonly renderHost: any;
	private readonly user = username();
	/** Pi's retry / compaction / branch-summary indicator, shown in the head row's live slot; the host owns its timers. */
	private hostStatus: HostStatusIndicator;

	constructor(tui: any, editorTheme: any, kb: any, private readonly providers: GeekEditorProviders) {
		// Embedded mode makes Pi route every status here instead of adding a standalone row above the editor.
		super(tui, editorTheme, kb, { embedWorkingStatus: true });
		this.renderHost = tui;
		// The store must point at the session directory BEFORE the registry scans it: the scan seeds
		// the id serial, and a scan of the wrong directory would hand out ids that already exist.
		if (providers.imageStoreDir) setImageStoreDir(providers.imageStoreDir);
		this.imageAttachments = new ImageAttachmentList();
		// Terminal paste (Cmd+V) of a copied image file arrives as an escaped path through the host's
		// private handlePaste, which handleInput calls via `this` — so an instance wrapper sees it.
		const hostPaste = (this as any).handlePaste;
		if (typeof hostPaste === "function") {
			(this as any).handlePaste = (pastedText: string) => {
				if (!this.insertImageToken(pastedText, (token) => hostPaste.call(this, token))) hostPaste.call(this, pastedText);
			};
		}
	}

	// Image attachments as text tokens (the Claude Code model). The host clipboard flow writes
	// <tmpdir>/pi-clipboard-<uuid>.<ext> and calls insertTextAtCursor(path); that call becomes a literal
	// `[Image #N] ` token plus a registry entry, so history, Backspace and copy/move need no key routing.
	// Submit stays with the host; Pi's `input` event resolves the tokens (index.ts, editor/image-submit.ts).
	// With imageAttachments off every path below falls through to the host behavior.
	private readonly imageAttachments: ImageAttachmentList;

	/** Attachments `[Image #N]` tokens may resolve to; empty while the feature is disabled. */
	getImageAttachments(): readonly ImageAttachment[] {
		return loadConfig().imageAttachments ? this.imageAttachments.list() : [];
	}

	insertTextAtCursor(text: string): void {
		if (!this.insertImageToken(text, (token) => super.insertTextAtCursor(token))) super.insertTextAtCursor(text);
	}

	/** Turn a pasted image path into a `[Image #N] ` token via `insert`; false leaves it to the host. */
	private insertImageToken(text: string, insert: (token: string) => void): boolean {
		if (!loadConfig().imageAttachments) return false;
		const filePath = pastedImageFilePath(text);
		const attachment = filePath ? this.imageAttachments.addFromPath(filePath) : null;
		if (!attachment) return false;
		insert(`[Image #${attachment.id}] `);
		return true;
	}

	handleInput(data: string): void {
		// Backspace/Delete remove a whole `[Image #N] ` next to the cursor in one stroke (like Claude Code chips).
		const backward = data === "\x7f" || data === "\x08";
		if ((backward || data === "\x1b[3~") && loadConfig().imageAttachments && this.deleteImageToken(backward)) return;
		super.handleInput(data);
	}

	private deleteImageToken(backward: boolean): boolean {
		const state = (this as any).state as { lines: string[]; cursorLine: number; cursorCol: number } | undefined;
		if (!state || typeof state.cursorCol !== "number") return false;
		const line = state.lines[state.cursorLine] ?? "";
		const match = backward
			? /\[Image #\d+\] ?$/.exec(line.slice(0, state.cursorCol))
			: /^\[Image #\d+\] ?/.exec(line.slice(state.cursorCol));
		if (!match) return false;
		const start = backward ? state.cursorCol - match[0].length : state.cursorCol;
		(this as any).pushUndoSnapshot?.();
		state.lines[state.cursorLine] = line.slice(0, start) + line.slice(start + match[0].length);
		if (typeof (this as any).setCursorCol === "function") (this as any).setCursorCol(start);
		else state.cursorCol = start;
		this.onChange?.(this.getText());
		this.renderHost?.requestRender?.();
		return true;
	}

	// Not forwarded to super: Pi's own border would be discarded by render(). The live state already shows "working".
	override setWorkingStatusIndicator(indicator: HostStatusIndicator): void {
		this.hostStatus = indicator?.kind === "working" ? undefined : indicator;
	}

	private shownWord = "";
	private wordChangedAt = 0;

	// Repaint while the agent is live (shimmer + seconds); stops itself once the run is over.
	private syncTicker(): void {
		const live = getLiveState() !== undefined;
		if (live && !this.ticker) {
			this.ticker = setInterval(() => this.renderHost?.requestRender?.(), TICK_MS);
			this.ticker.unref?.();
		} else if (!live && this.ticker) {
			clearInterval(this.ticker);
			this.ticker = undefined;
		}
	}

	private liveStateText(): string {
		const live = getLiveState();
		if (!live) {
			this.shownWord = ""; // the next run decodes its first word in again
			return "";
		}
		const word = loadConfig().customWorkingMessage[live.name];
		const secs = (live.elapsedMs / 1000).toFixed(1);
		const now = Date.now();
		if (word !== this.shownWord) {
			this.shownWord = word;
			this.wordChangedAt = now;
		}
		return `${shimmerWord(word, now, this.wordChangedAt)}${geekFg("dim", " · ")}${geekFg("num", secs)}${geekFg("dim", "s")}`;
	}

	/** `+12 -3 ~4` (added mono, removed del, files dim; zero parts omitted), same colors as tool edit rows. */
	private diffStatText(): string {
		const stat = getGitDiffStat(this.providers.cwd);
		if (!stat) return "";
		const parts = [
			stat.added > 0 ? geekFg("mono", `+${stat.added}`) : "",
			stat.removed > 0 ? geekFg("delMark", `-${stat.removed}`) : "",
			stat.files > 0 ? geekFg("dim", `~${stat.files}`) : "",
		].filter(Boolean);
		return parts.join(" ");
	}

	// Priority: live state (right) and diff stat stay whole; the cwd path gives way first (keeps its tail).
	private headRow(width: number): string {
		const bodyWidth = Math.max(1, width - GEEK_PREFIX_WIDTH);
		const live = this.hostStatus?.renderInBorder(bodyWidth) || this.liveStateText();
		const stat = this.diffStatText();
		const host = basename(this.providers.cwd) || "host";
		const branch = this.providers.getBranch()?.branch;
		const cwd = displayCwd(this.providers.cwd);
		const fixed = [`${this.user}@${host}`, branch ? `(${branch})` : "", stat ? stripAnsi(stat) : ""].filter(Boolean);
		// cells left for the path: body − live state − fixed parts − the spaces between all parts (path included)
		const room = bodyWidth - (live ? safeVisibleWidth(live) + 1 : 0) - fixed.reduce((sum, part) => sum + safeVisibleWidth(part), 0) - fixed.length;
		const shownCwd = safeVisibleWidth(cwd) <= room ? cwd : room >= MIN_CWD_CELLS ? safeTakeTailToWidth(cwd, room) : "";
		const left = [
			`${geekHeadName("user", this.user)}${geekHeadContext(`@${host}`)}`,
			shownCwd ? geekHeadContext(shownCwd) : "",
			branch ? geekHeadContext(`(${branch})`) : "",
			stat,
		].filter(Boolean).join(" ");
		return geekRow("head-user", geekSplitRow(left, live, bodyWidth), width);
	}

	/**
	 * Head row + rule + footer rows: the editor-slot frame keeps them under an open selector (the input row stays
	 * hidden). The footer lives inside the editor, so it would vanish with it otherwise.
	 */
	renderChrome(width: number): string[] {
		this.syncTicker();
		return [this.headRow(width), ...this.footerRows(width)];
	}

	private footerRows(width: number): string[] {
		return [geekFg("rule", "─".repeat(Math.max(1, width))), this.statuslineRow(width)];
	}

	private renderInputLines(text: string, width: number): string[] {
		const logical = text.length > 0 ? text.split("\n") : [""];
		const cursor = this.getCursor();
		const cursorLine = clamp(cursor.line, 0, logical.length - 1);
		// Wrap where Pi laid the text out, so line breaks and up/down movement agree.
		const wrapWidth = Number((this as any).lastWidth) || inputBodyWidth(width);
		const rows: string[] = [];
		for (let i = 0; i < logical.length; i++) {
			let line = logical[i] ?? "";
			if (i === cursorLine) {
				const col = clamp(cursor.col, 0, line.length);
				const after = line.slice(col);
				const glyph = firstCodePoint(after);
				// With Pi's hardware cursor on, the terminal draws the cursor (and its blink/trail effects) at the marker.
				const native = this.focused && this.renderHost?.getShowHardwareCursor?.() === true;
				const block = native ? glyph : geekBg("ink", geekFg("bg", glyph || " "));
				line = `${colorImageTokens(line.slice(0, col))}${this.focused ? CURSOR_MARKER : ""}${block}${colorImageTokens(glyph ? after.slice(glyph.length) : after)}`;
			} else {
				line = colorImageTokens(line);
			}
			const wrapped = safeWrapTextWithAnsi(line, wrapWidth);
			rows.push(...(wrapped.length > 0 ? wrapped : [""]));
		}
		return rows.map((row, index) => {
			const prompt = index === 0 ? geekFg("ink", PROMPT) : " ".repeat(PROMPT.length);
			return geekRow("blank", `${prompt}${row}`, width);
		});
	}

	/** Pi's open autocomplete as a panel model: slash commands, or (any other list) file and path completion. */
	private menuItems(): (SlashMenuModel & { slash: boolean }) | null {
		const state = (this as any).state as { lines?: string[]; cursorLine?: number; cursorCol?: number } | undefined;
		const list = (this as any).autocompleteList as { filteredItems?: SlashItem[]; selectedIndex?: number; maxVisible?: number } | undefined;
		if (!(this as any).autocompleteState || !list || !Array.isArray(list.filteredItems) || !state || !Array.isArray(state.lines)) return null;
		const line = state.lines[state.cursorLine ?? 0] ?? "";
		const raw = line.slice(0, Math.max(0, state.cursorCol ?? 0));
		const before = raw.trimStart();
		const lineStart = (state.cursorLine ?? 0) === 0 && before.startsWith("/");
		const inline = (this as any).autocompleteState === "regular" && INLINE_SLASH_TOKEN.test(raw);
		const slash = lineStart || inline;
		// Pi clears its list a frame after the slash context ends: that stale list is not a file completion.
		if (!slash && list === this.menuList) return null;
		const items = list.filteredItems;
		return {
			items,
			selected: clamp(list.selectedIndex ?? 0, 0, Math.max(0, items.length - 1)),
			maxVisible: clamp(list.maxVisible ?? 6, 1, 20),
			withSlash: slash && (inline && !lineStart ? true : !before.includes(" ")),
			kind: slash ? "commands" : "files",
			slash,
		};
	}

	/** Live info appended to a command's description in the popup. */
	private slashHints(): Record<string, string> {
		const hints: Record<string, string> = {};
		const model = this.providers.getModelInfo()?.id;
		if (model) hints["/model"] = `now ${model}`;
		const percent = this.contextPercent();
		if (percent !== null) hints["/compact"] = `ctx ${percent.toFixed(0)}%`;
		return hints;
	}

	private contextPercent(): number | null {
		const usage = this.providers.getContextUsage();
		if (!usage || !usage.contextWindow) return null;
		if (typeof usage.percent === "number" && Number.isFinite(usage.percent)) return usage.percent;
		return typeof usage.tokens === "number" ? (usage.tokens / usage.contextWindow) * 100 : null;
	}

	/** Footer: the one-row nvim-style statusline (spec §9). */
	private statuslineRow(width: number): string {
		const usage = this.providers.getContextUsage();
		const info = this.providers.getModelInfo();
		return renderStatusline(
			{
				provider: info?.provider,
				modelId: info?.id,
				reasoning: info?.reasoning,
				thinkingLevel: info?.thinkingLevel,
				bashMode: this.getText().trimStart().startsWith("!"),
				contextWindow: usage?.contextWindow,
				tokens: usage?.tokens,
				percent: this.contextPercent(),
				cacheHitPercent: this.providers.getTokenUsage()?.cacheHitPercent,
				status: oneLine(stripAnsi(this.providers.getFooterStatus() ?? "")),
			},
			width,
		);
	}

	render(width: number): string[] {
		const parentLines = super.render(inputBodyWidth(width));
		if (parentLines.length === 0) return parentLines;
		const border = findLastBorderIndex(parentLines);
		const parentAutocomplete = border >= 0 ? parentLines.slice(border + 1) : [];

		// Autocomplete (slash commands, file paths): popup panel ABOVE the input head (transcript → menu → head →
		// input), floating over the transcript in fullscreen. Only a list without items to read keeps Pi's rows.
		const open = this.menuItems();
		const list = (this as any).autocompleteList;
		if (open?.slash) this.menuList = list;
		else if (list !== this.menuList) this.menuList = undefined;
		const hints = open?.slash ? this.slashHints() : {};
		const pane = this.floatingMenu();
		const menuRows = open ? renderSlashMenu(open, width, hints) : [];
		const menu = pane ? [] : menuRows;
		const autocomplete = open || this.menuList ? [] : parentAutocomplete.map((line) => geekRow("blank", line, width));

		const input = this.renderInputLines(this.getText(), width);
		const body = [this.headRow(width), ...input, ...autocomplete, ...this.footerRows(width)];
		if (pane) {
			this.slashPaneItems = open && open.items.length > 0 ? menuRows.length - 2 : 0;
			pane.show(open ? { rows: menuRows, width, bodyRows: body.length } : undefined);
		}
		this.mouseRows = { menu: menu.length, items: open && open.items.length > 0 ? menu.length - 2 : 0, input: input.length, autocomplete: autocomplete.length, slash: !!open };
		this.syncTicker();
		return [...menu, ...body];
	}

	private floatingMenu(): FloatPane | undefined {
		if (this.renderHost?.mode !== "fullscreen") return undefined;
		return (this.slashPane ??= new FloatPane(this.renderHost, this, (event) => {
			const result = routeSlashMenuMouse((this as any).autocompleteList, event, this.slashPaneItems);
			// A focus result would move the keyboard from the editor to the pane.
			return result && { ...result, focus: false };
		}));
	}

	/**
	 * Pi (>= 1.1) hit-tests mouse events against ITS layout: top border, input rows, bottom border, list rows below.
	 * Ours differs (slash menu above the head row, no borders), so translate before delegating: in-flow slash-menu
	 * rows go to the list (routeSlashMenuMouse), input rows (x shifted past rail + prompt) and file-autocomplete
	 * rows go to Pi's coordinates, footer rows are ignored.
	 */
	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const rows = this.mouseRows;
		if (event.y < rows.menu) {
			const result = routeSlashMenuMouse((this as any).autocompleteList, event, rows.items);
			return result ? { ...result, focus: true } : undefined;
		}
		const parent = super.handleMouse;
		const y = event.y - rows.menu; // 0 = head row, then input rows, file-autocomplete rows, footer rows
		if (y > rows.input + rows.autocomplete) return undefined;
		const listStart = Number((this as any).renderedVisibleLineCount) + 2;
		if (y > rows.input) return parent.call(this, { ...event, y: listStart + (y - rows.input - 1) });
		// Slash menu open: Pi's own list rows are not drawn, so an input-row event must never land in its list zone.
		if (rows.slash && y >= listStart) return { handled: true, focus: true };
		if (y === 0) return parent.call(this, { ...event, y });
		// Input rows: our text starts after the rail + prompt cells; Pi's starts after its paddingX.
		const padding = Math.min(Number((this as any).paddingX) || 0, Math.max(0, Math.floor((event.width - 1) / 2)));
		const x = Math.max(0, event.x - GEEK_PREFIX_WIDTH - PROMPT.length) + padding;
		return parent.call(this, { ...event, x, y });
	}
}

// Renders its own grammar rows: the editor-slot frame must not wrap them.
(GeekEditor.prototype as any)[OWN_EDITOR_ROWS] = true;
