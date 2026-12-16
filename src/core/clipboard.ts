// Clipboard sharing: the clipboard follows the pointer. When control leaves a machine, that machine
// sends its clipboard text if it changed since the last one sent or received, so it is already on the
// other side when you paste there. Text only.

/** Larger copies stay where they are (the link limit is a few times this, for JSON escaping). */
export const MAX_CLIP_CHARS = 1_000_000;

export class ClipSync {
	/** The text both machines last agreed on: sent from here or received here. */
	last: string | null = null;
	/** Set when a copy was too large to send; cleared when sent or replaced. */
	tooLarge = false;

	/** What to send when control leaves this machine, given this machine's clipboard text now. */
	outgoing(current: string | null | undefined): string | undefined {
		if (!current || current === this.last) return undefined;
		if (current.length > MAX_CLIP_CHARS) {
			this.tooLarge = true;
			return undefined;
		}
		this.tooLarge = false;
		this.last = current;
		return current;
	}

	/** Text from the other machine: what to put on this clipboard, if anything. */
	incoming(text: unknown): string | undefined {
		if (typeof text !== 'string' || !text || text.length > MAX_CLIP_CHARS) return undefined;
		this.last = text;
		return text;
	}
}
