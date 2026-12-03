import { truncateToWidth } from "@earendil-works/pi-tui";
import { geekBg, geekFg } from "../theme/geek-palette.js";

export const PAD = 1; // inner horizontal padding of the panel, both sides

const SGR = /\x1b\[[0-9;]*m/g;
const FULL_RESET = /\x1b\[0?m/g;
const BG_RESET = /\x1b\[49m/g;
const TOP = /^[╭┌]─*(.*?)─*[╮┐]$/;
const BOTTOM = /^[╰└]─*[╯┘]$/;
const TEE = /^├─*┤$/;
const SIDED = /^│.*│$/;
const STROKE = /^─+$/;
const LEFT_EDGE = /^((?:\x1b\[[0-9;]*m|\s)*)│/;
const RIGHT_EDGE = /│((?:\x1b\[[0-9;]*m|\s)*)$/;

export const plain = (row: string): string => row.replace(/\x1b\][^\x07]*\x07/g, "").replace(SGR, "");

function surfaceStart(surface: "panel" | "panelSel"): string {
	return geekBg(surface, "\0").split("\0")[0]!;
}

function inkStart(): string {
	return geekFg("ink", "\0").split("\0")[0]!;
}

/** One panel row of `panelWidth` cells: content clamped to the padded inner width, panel bg (or panelSel) surviving the row's own SGR resets. */
export function panelRow(row: string, panelWidth: number, surface: "panel" | "panelSel" = "panel"): string {
	const pad = " ".repeat(PAD);
	const clamped = truncateToWidth(row, Math.max(0, panelWidth - 2 * PAD), "", true);
	const bg = surfaceStart(surface);
	const survives = clamped.replace(FULL_RESET, (reset) => `${reset}${bg}${inkStart()}`).replace(BG_RESET, (reset) => `${reset}${bg}`);
	return `${bg}${inkStart()}${pad}${survives}${pad}\x1b[49m\x1b[39m`;
}

const kindOf = (line: string): "top" | "bottom" | "tee" | "sided" | "stroke" | "other" =>
	TOP.test(line) ? "top" : BOTTOM.test(line) ? "bottom" : TEE.test(line) ? "tee" : SIDED.test(line) ? "sided" : STROKE.test(line) ? "stroke" : "other";

/** A child that draws its own rounded box (SuPi ask-user, the MCP panel): `╭ title ╮`, `│ … │` rows, optional `├─┤` rules, `╰─╯`. */
export function isBoxFrame(rows: readonly string[]): boolean {
	const lines = rows.map((row) => plain(row).trim());
	let start = 0;
	let end = lines.length;
	while (start < end && lines[start] === "") start++;
	while (end > start && lines[end - 1] === "") end--;
	if (end - start < 2 || kindOf(lines[start]!) !== "top" || kindOf(lines[end - 1]!) !== "bottom") return false;
	return lines.slice(start + 1, end - 1).every((line) => ["sided", "tee", "stroke"].includes(kindOf(line)));
}

/**
 * A self-drawn box as panel content: the top border becomes the header row (its title, dim), side glyphs become
 * spaces, rules become blank rows, the bottom border goes. Rows stay 1:1 otherwise, so mouse rows still line up.
 * Anything that is not a box passes through.
 */
export function unframeBox(rows: readonly string[]): string[] {
	if (!isBoxFrame(rows)) return [...rows];
	return rows.flatMap((row) => {
		const line = plain(row).trim();
		switch (kindOf(line)) {
			case "top": {
				const title = TOP.exec(line)![1]!.trim();
				return [title ? geekFg("dim", title) : ""];
			}
			case "bottom": return [];
			case "tee":
			case "stroke": return [""];
			case "sided": return [row.replace(LEFT_EDGE, "$1 ").replace(RIGHT_EDGE, " $1")];
			default: return [row];
		}
	});
}
