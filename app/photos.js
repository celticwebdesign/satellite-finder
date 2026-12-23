/* Which bundled photo goes with a satellite: its own if there is one, else one of the same type (from its catalogue name).
   Tested in tests/photos.test.mjs. */
export function photoFor(photos, id, name) {
  return photos.find((p) => p.ids && p.ids.includes(id)) || photos.find((p) => p.match && new RegExp(p.match, 'i').test(name)) || null;
}
/** Catalogue names ending R/B are rocket bodies: used stages left in orbit. */
export const isRocketBody = (name) => /\bR\/B\b/i.test(name);
