/**
 * Widths of the Gmail-style floating AI chat (`components/FloatingAIChat`).
 * Kept here so the workspace inset and the panel cannot drift apart.
 */
export const FLOATING_CHAT_WIDTH = {
  minimized: 288,
  standard: 420,
  expanded: 640,
} as const;

/** `right-6` on the panel plus a breathing gap so content never touches it. */
const RIGHT_OFFSET_PX = 24;
const GAP_PX = 24;

export interface FloatingChatState {
  open: boolean;
  minimized: boolean;
  expanded: boolean;
}

/**
 * Right-hand gutter the recomposed surface must reserve so the viewport-fixed
 * AI chat never covers relic entries. Zero when the panel is closed.
 */
export const floatingChatInset = ({ open, minimized, expanded }: FloatingChatState): number => {
  if (!open) return 0;
  const width = minimized
    ? FLOATING_CHAT_WIDTH.minimized
    : expanded
      ? FLOATING_CHAT_WIDTH.expanded
      : FLOATING_CHAT_WIDTH.standard;
  return width + RIGHT_OFFSET_PX + GAP_PX;
};
