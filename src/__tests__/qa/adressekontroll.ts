/**
 * Kontrollen av én av de to publiserte adressene
 * (docs/nanomol-navnebytte.md, «Begge adressene»): begge er fulle innganger til den samme
 * appen, uten videresending. Kjøres én gang per adresse, som en kort,
 * begrenset kontroll etter docs/qa-testmiljo.md:
 *
 *   QA_PRODUKSJON=ja APP_URL=https://nanomol.no npx vite-node src/__tests__/qa/adressekontroll.ts
 *   QA_PRODUKSJON=ja APP_URL=https://ousfar.vercel.app npx vite-node src/__tests__/qa/adressekontroll.ts
 *
 * Uten `QA_PRODUKSJON` går den i det lokale testmiljøet, der `/api/*` ikke
 * finnes (det er Vercels funksjoner), så A4 hoppes over.
 *
 * Punktene, alle på adressen som kontrolleres:
 * - A1 innloggingen (passordet skrives bare inn på den godkjente adressen,
 *   `testmiljo.ts`), og forsiden etter den;
 * - A2 en direktelenke (`#/grupper`) åpnet i en ny side med økten: siden
 *   svarer 200 uten videresending, og appen åpner det lenken peker på;
 * - A3 det installasjonen og varslene trenger: manifestet med start og
 *   område på samme adresse, og tjenestearbeideren for varslene;
 * - A4 et API-kall: `/api/kuratering-ko` avviser uten token og svarer med
 *   økten (bare lesing, for systemarkitektene).
 *
 * Bare lesing: ingenting lagres, og ingen varsler slås på.
 */
import { krev, lagKontroll, type Side } from './kontroll'
import { apneTestmiljo } from './testmiljo'

const miljo = await apneTestmiljo()
const { url, modus } = miljo
const { punkt, paa, rapport } = lagKontroll(`adresser ${new URL(url).host}`)

/** Samme adresse som den som kontrolleres, og ingen videresending underveis. */
function heltHer(side: Side, svar: { status(): number; request(): { redirectedFrom(): unknown } } | null) {
  krev(new URL(side.url()).origin === url, `siden står på ${new URL(side.url()).origin}, ikke ${url}`)
  krev(svar && svar.status() === 200, `svarte ${svar?.status()}`)
  krev(svar.request().redirectedFrom() === null, 'siden ble sendt videre')
}

let side: Side = null
try {
  await punkt('A1 innloggingen og forsiden', async () => {
    await miljo.forlop()
    side = paa(await miljo.side())
    // Innloggingen står alt på forsiden; siden lastes på nytt med økten.
    const svar = await side.reload()
    heltHer(side, svar)
    await side.locator('.forside__hovedhandling').waitFor({ timeout: 30_000 })
    return 'innlogget, forsiden vises'
  })

  await punkt('A2 direktelenke i en ny side', async () => {
    await miljo.forlop()
    side = paa(await miljo.side())
    const svar = await side.goto(`${url}/#/grupper`)
    heltHer(side, svar)
    await side.locator('section.gruppeside').first().waitFor({ timeout: 30_000 })
    const hash = await side.evaluate(() => location.hash)
    krev(hash === '#/grupper', `adressen ble ${hash}`)
    return 'gruppeoversikten åpnet på samme adresse'
  })

  await punkt('A3 installasjon og varsler', async () => {
    const svar = await side.evaluate(async () => {
      const m = await fetch('/manifest.webmanifest', { redirect: 'manual' })
      const manifest = (await m.json()) as { start_url: string; scope: string }
      const arbeider = await fetch('/chatvarsler.js', { redirect: 'manual' })
      return {
        manifest: m.status,
        start: new URL(manifest.start_url, m.url).origin,
        omrade: new URL(manifest.scope, m.url).origin,
        arbeider: arbeider.status,
        type: arbeider.headers.get('content-type') ?? '',
      }
    })
    krev(svar.manifest === 200 && svar.start === url && svar.omrade === url, `manifestet: ${JSON.stringify(svar)}`)
    krev(svar.arbeider === 200 && /javascript/.test(svar.type), `tjenestearbeideren: ${svar.arbeider} ${svar.type}`)
    return 'manifestet og tjenestearbeideren på samme adresse'
  })

  await punkt('A4 API-kall', async () => {
    if (modus === 'lokal') return 'hoppet over: /api/* finnes bare på Vercel'
    await miljo.forlop()
    const svar = await side.evaluate(async () => {
      const kapsler = document.cookie
        .split('; ')
        .map((k) => k.split('='))
        .filter(([n]) => /^sb-[a-z0-9]+-auth-token(\.\d+)?$/.test(n!))
        .sort(([a], [b]) => a!.localeCompare(b!, 'en', { numeric: true }))
      const verdi = decodeURIComponent(kapsler.map(([, v]) => v).join(''))
      const json = verdi.startsWith('base64-') ? atob(verdi.slice(7).replace(/-/g, '+').replace(/_/g, '/')) : verdi
      const token = (JSON.parse(json) as { access_token: string }).access_token
      const uten = await fetch('/api/kuratering-ko', { method: 'POST', redirect: 'manual' })
      const med = await fetch('/api/kuratering-ko', { method: 'POST', redirect: 'manual', headers: { authorization: `Bearer ${token}` } })
      const kropp = (await med.json().catch(() => null)) as { grener?: unknown } | null
      return { uten: uten.status, med: med.status, grener: Array.isArray(kropp?.grener) }
    })
    krev(svar.uten === 401, `uten token: ${svar.uten}`)
    krev(svar.med === 200 && svar.grener, `med økten: ${svar.med}`)
    return 'avviser uten token (401), svarer med økten (200)'
  })
} finally {
  await miljo.avslutt()
}
rapport()
