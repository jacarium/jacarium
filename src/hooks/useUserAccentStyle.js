/**
 * The current user's colour as a style for a container: the element carries the data-colour properties
 * (src/utils/dataColour.js) and `--selection-accent`, which the selected rows inside it use for their accent bar
 * and tint (src/components/common/sidebar/selectionStyle.js).
 *
 * The colour is the one the app derives from the person's identity (getUserColor of the machine id: the bar of
 * your own documents in the Documents list, your cursor for collaborators). It is painted, not hard-coded: under a
 * colour-vision palette or high contrast the stylesheet swaps it for the palette's category colour, at once and
 * without a re-render. Until the identity is known (it is read once, asynchronously) there is no style, and the
 * rows fall back to the theme's blue.
 */
import { useEffect, useMemo, useState } from 'react';
import { getMachineId } from '../utils/cloudCentralSync';
import { getUserColor } from '../utils/userColors';
import { paint } from '../utils/dataColour';

let knownId = null;

export function useUserAccentStyle() {
  const [id, setId] = useState(knownId);
  useEffect(() => {
    if (knownId) return undefined;
    let mounted = true;
    Promise.resolve().then(() => getMachineId()).then((value) => { knownId = value || null; if (mounted && value) setId(value); }).catch(() => { /* no identity: the theme's blue */ });
    return () => { mounted = false; };
  }, []);
  return useMemo(() => (id ? { ...paint(getUserColor(id)), '--selection-accent': 'var(--dc)' } : undefined), [id]);
}
