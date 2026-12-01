/**
 * Henter manifestet slik Chrome gjør (uten informasjonskapsler) og forteller
 * om det kom, hva slags innhold det var og hva det sier. Brukes i den
 * midlertidige installasjonsprøven (Issue #673) for å se fra telefonen selv
 * om manifestet kan hentes og tolkes.
 */
export interface Manifestkontroll {
  adresse: string
  /** HTTP-status, eller `null` når forespørselen ikke kom fram. */
  status: number | null
  innholdstype: string | null
  /** Feilen ved henting eller tolking, eller `null`. */
  feil: string | null
  /** Feltene som avgjør installasjonen, med adressene løst opp. */
  felt: Record<string, string>
}

const tekst = (v: unknown) => (typeof v === 'string' ? v : v === undefined ? '(mangler)' : JSON.stringify(v))

/** Kontrollerer manifestet på `adresse`. Kaster aldri. */
export async function kontrollerManifest(adresse: string, hent: typeof fetch = fetch): Promise<Manifestkontroll> {
  const svar: Manifestkontroll = { adresse, status: null, innholdstype: null, feil: null, felt: {} }
  try {
    const respons = await hent(adresse, { credentials: 'omit', cache: 'no-store' })
    svar.status = respons.status
    svar.innholdstype = respons.headers.get('content-type')
    const manifest = JSON.parse(await respons.text()) as Record<string, unknown>
    const los = (v: unknown, base: string) => {
      if (typeof v !== 'string') return tekst(v)
      try {
        return new URL(v, base).href
      } catch {
        return `${v} (ugyldig adresse)`
      }
    }
    const start = los(manifest.start_url, adresse)
    const ikoner = Array.isArray(manifest.icons) ? (manifest.icons as Record<string, unknown>[]) : []
    svar.felt = {
      name: tekst(manifest.name),
      short_name: tekst(manifest.short_name),
      display: tekst(manifest.display),
      start_url: start,
      scope: los(manifest.scope, adresse),
      id: manifest.id === undefined ? `(mangler; blir ${start})` : los(manifest.id, start),
      theme_color: tekst(manifest.theme_color),
      background_color: tekst(manifest.background_color),
      icons: ikoner.map((i) => `${tekst(i.src)} ${tekst(i.sizes)} ${tekst(i.purpose ?? 'any')}`).join('; ') || '(ingen)',
    }
    if (!respons.ok) svar.feil = `Svarte ${respons.status}.`
  } catch (feil) {
    svar.feil = feil instanceof Error ? feil.message : String(feil)
  }
  return svar
}
