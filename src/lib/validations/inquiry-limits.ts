export const MAX_ITEM_COLOR_PALETTE_LENGTH = 150;
export const MAX_COLOR_PALETTE_LENGTH = 160;
export const MAX_INSPIRATION_NOTES_LENGTH = 1200;

// There is no customer-facing maximum on batch size, servings, or guest count.
// These ceilings only reject malformed or abusive payloads; no real order should reach them.
export const MAX_ORDER_ITEM_COUNT = 10_000;
export const MAX_GUEST_COUNT = 10_000;
