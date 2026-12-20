/**
 * Hvor lenge `findBy*` og `waitFor` venter i komponenttestene.
 *
 * Testing Library gir dem ett sekund, uansett hva testgrensen er
 * (`testTimeout` i `vite.config.ts`). På en travel CI-maskin rekker ikke
 * alltid en side å tegne seg på ett sekund, og testen ble rød uten at noe var
 * galt: samme kode var grønn i neste kjøring (#559). Grensen her er romslig
 * nok til det, og kort nok til at en test som venter på noe som aldri kommer,
 * feiler på sin egen linje lenge før testgrensen.
 *
 * Ingen påstand blir svakere: en test som finner det den venter på, er ferdig
 * like fort som før; bare vinduet er større. Fila kjøres før hver testfil
 * (`test.setupFiles`), og gjør ingenting i testene som ikke har en nettleser.
 */
export const VENTEGRENSE_MS = 10_000

if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/dom')
  configure({ asyncUtilTimeout: VENTEGRENSE_MS })
}
