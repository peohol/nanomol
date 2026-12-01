/**
 * Fagmiljøet brukeren arbeider i, slik nettleserkontrollene leser og bytter
 * det: i toppmenyen (`Fagmiljomeny`), foran kontoen. Bare den som har flere å
 * velge mellom, ser det; for andre er navnet tomt.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Side = any

/** Knappen i toppmenyen, med fagmiljøets navn («Fagmiljø: …»). */
export const FAGMILJOKNAPP = /^Fagmiljø: /

/** Navnet på fagmiljøet i toppmenyen, også når menyen er kompakt og bare viser ikonet; tomt uten valget. */
export async function arbeidsfagmiljoet(side: Side): Promise<string> {
  const navn = side.locator('.fagmiljomeny__navn')
  return (await navn.count()) ? ((await navn.first().textContent()) ?? '').trim() : ''
}

/** Bytter fagmiljøet fra toppmenyen og venter til navnet der er det nye. */
export async function byttFagmiljoITopp(side: Side, til: string, ms = 10_000) {
  await side.getByRole('button', { name: FAGMILJOKNAPP }).click()
  await side.locator('ul[aria-label="Fagmiljøet du arbeider i"] button').filter({ hasText: til }).first().click()
  const frist = Date.now() + ms
  while ((await arbeidsfagmiljoet(side)) !== til) {
    if (Date.now() > frist) throw new Error(`arbeider ikke i ${til} etter ${ms} ms`)
    await new Promise((ok) => setTimeout(ok, 100))
  }
}
