/**
 * The look of a SELECTED row in a sidebar tree - one place, so a selected folder, file, category and document, and
 * the open document's marker, are the same everywhere.
 *
 * The accent is the USER'S colour: `--selection-accent`, which a tree (SelectableTree) sets from the colour the
 * app already gives each person (src/utils/userColors.js - the bar of your own documents, your collaboration
 * cursor), painted as a data colour (src/utils/dataColour.js), so under a colour-vision palette or high contrast
 * it is the palette's own category colour, live. Where no tree sets it (a list that is not a tree), the accent is
 * the theme's blue, as before.
 *
 *   SELECTED_BAR   the left accent bar (the row has `border-l-4`)
 *   SELECTED_TINT  the faint background: the same colour at 10%
 *
 * (Whole class names: the stylesheet is generated from the names it finds written out.)
 */
export const SELECTED_BAR = 'border-[color:var(--selection-accent,var(--os-blue))]';
export const SELECTED_TINT = 'bg-[color-mix(in_srgb,var(--selection-accent,var(--os-blue))_10%,transparent)]';
export const SELECTED_ROW = 'bg-[color-mix(in_srgb,var(--selection-accent,var(--os-blue))_10%,transparent)] border-[color:var(--selection-accent,var(--os-blue))]';
