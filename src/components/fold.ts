/*
 * Shared by FoldCard and the server components inside it. Kept out of the
 * "use client" file: a server component importing a constant from a client
 * module gets a client reference, not the string.
 */
/**
 * For a FoldCard with `peek`: put this class on the parts of the body to hide
 * while the card is closed. Everything else in the body stays in view.
 */
export const FOLD_OPEN_ONLY = "group-data-[open=false]/fold:hidden";

/** Fired (bubbling) by anything inside a FoldCard that wants the card opened, such as a click on a peeked item. */
export const FOLD_OPEN_EVENT = "callbackiq:fold-open";
