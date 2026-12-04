import { useUserAccentStyle } from '../../../hooks/useUserAccentStyle';

/**
 * The scrolling box of a sidebar tree (the FILES tree, the DOCUMENTS tree) with its keyboard-focus outline.
 *
 * The tree is one focusable element (src/hooks/useTreeSelection.js gives its props). While it has the keyboard's
 * focus, an outline is drawn around the WHOLE visible list - from the section's left edge to its right edge,
 * from under the header to the bottom of the box - whatever row is selected (a folder, a file, a category).
 *
 * The outline is its own layer over the list, not a border or shadow of the scrolling element: a row's hover or
 * selected background, a positioned row, an open folder's children can never cover or cut a piece of it, and a
 * parent's `overflow: hidden` cannot clip it (it lies inside the box). It takes no clicks and no space.
 *
 * @param {object} treeProps  from useTreeSelection (ref, tabIndex, role, onKeyDown)
 * @param {string} [className] classes of the scrolling element
 * @param {string} [frameTestId='tree-focus-outline']
 */
export default function SelectableTree({ treeProps, className = '', frameTestId = 'tree-focus-outline', children, ...rest }) {
  // the selected rows' accent is the user's colour (--selection-accent, see selectionStyle.js)
  const accent = useUserAccentStyle();
  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <div {...rest} {...treeProps} data-tree="true" style={accent} className={`peer flex-1 min-h-0 overflow-y-auto focus:outline-hidden ${className}`}>
        {children}
      </div>
      <div aria-hidden="true" data-testid={frameTestId} className="pointer-events-none absolute inset-0 z-10 hidden peer-focus-visible:block ring-2 ring-inset ring-os-blue/70" />
    </div>
  );
}
