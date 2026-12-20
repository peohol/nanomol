/**
 * Formen på en InChIKey. Står for seg, uten forbindelsesdataene, så det som
 * bare kontrollerer formen (lesingen av kjemikopien i appen), ikke drar hele
 * `src/data/forbindelser.ts` med seg.
 */
export const INCHIKEY = /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/
