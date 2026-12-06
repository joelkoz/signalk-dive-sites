// Public (non-/plugins) URLs: every chart user loads symbols and guide images,
// signed in or not, so they are not under the admin-only plugin router.

export const PUBLIC_ROUTE = '/signalk/divesite'
export const SYMBOL_ROUTE = `${PUBLIC_ROUTE}/symbols`
export const IMAGE_ROUTE = `${PUBLIC_ROUTE}/images`

/** Server-relative URL of a guide image (works on any host name, offline). */
export const imageUrl = (guideKey: string, file: string): string =>
  `${IMAGE_ROUTE}/${encodeURIComponent(guideKey)}/${encodeURIComponent(file)}`
