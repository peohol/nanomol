import { useCallback, useEffect, useRef, useState } from 'react'
import { malFraAdresse, type Lenkemal } from '../direktelenker/mal'
import type { Analyttkatalog } from '../domain/analyttkatalog'
import { oppAdresse, standardsti, stiTil } from '../domain/hierarki'
import { adresse, FORSIDE, kanoniskAdresse, lesRute, sammeRute, type Rute } from '../domain/rute'
import { STOFFREGISTER, type Stoffregister } from '../domain/stoffregister'
import { stoppNavigasjon } from './navigasjonsvakt'

/** Det adressene tolkes med: stoffregisteret med koblingene, og analyttkatalogen. */
export interface Adressegrunnlag {
  register: Stoffregister
  katalog?: Analyttkatalog
}

/**
 * Skriver en eldre adresse til en fagside — et navn, et alias eller en gammel
 * analyttadresse som `#/analytt/HBUP` — om til den kanoniske, uten å legge
 * noe nytt i historikken. Tilbakeknappen går da dit man kom fra, ikke til den
 * gamle adressen.
 */
function rettAdressen({ register, katalog }: Adressegrunnlag): void {
  const kanonisk = kanoniskAdresse(window.location.hash, register, katalog)
  if (kanonisk) window.history.replaceState(window.history.state, '', kanonisk)
}

/** Nøkkelen appen bruker i `history.state` for inngangsveien. */
const INNGANGSVEI = 'ousfarFra'

/**
 * Adressen brukeren kom fra til oppføringen som står i historikken nå, når
 * hen kom dit fra en side i appen. `null` når oppføringen er den appen ble
 * åpnet på (et bokmerke, en lenke utenfra, en ny fane); `undefined` når
 * appen ikke har sett oppføringen før.
 */
export function inngangsvei(): string | null | undefined {
  const tilstand: unknown = window.history.state
  if (!tilstand || typeof tilstand !== 'object' || !(INNGANGSVEI in tilstand)) return undefined
  const fra = (tilstand as Record<string, unknown>)[INNGANGSVEI]
  return typeof fra === 'string' ? fra : null
}

/**
 * Nøkkelen for plassen oppføringen har i historikken, talt fra den appen ble
 * åpnet på. Med den vet appen hvor langt tilbake- eller framknappen gikk, og
 * kan gå tilbake dit brukeren sto når et skjema stopper byttet
 * (`navigasjonsvakt.ts`).
 */
const PLASS = 'ousfarNr'

/** Plassen til oppføringen som står nå, eller `undefined` når appen ikke har sett den før. */
function plass(): number | undefined {
  const tilstand: unknown = window.history.state
  const nr = tilstand && typeof tilstand === 'object' ? (tilstand as Record<string, unknown>)[PLASS] : undefined
  return typeof nr === 'number' && Number.isInteger(nr) ? nr : undefined
}

/** Plassen til oppføringen appen sist viste. */
let gjeldendePlass = 0

/**
 * Nøkkelen for sidene over oppføringen i hierarkiet, etter veien brukeren
 * gikk (`domain/hierarki.ts`): adressene fra forsiden og ned. Lukk og Escape
 * går til den nederste av dem ({@link gaaOpp}).
 */
const STI = 'ousfarSti'

/** Sidene over oppføringen som står nå, eller `undefined` når appen ikke har merket den. */
function lagretSti(): string[] | undefined {
  const tilstand: unknown = window.history.state
  const sti = tilstand && typeof tilstand === 'object' ? (tilstand as Record<string, unknown>)[STI] : undefined
  return Array.isArray(sti) && sti.every((a) => typeof a === 'string') ? sti : undefined
}

/** Sidene over oppføringen appen sist viste. */
let gjeldendeSti: string[] = []

/**
 * Tilstanden i historikken med inngangsveien `fra`, plassen `nr` og sidene
 * over i hierarkiet, og det andre som sto der.
 */
function medInngangsvei(fra: string | null, nr: number, sti: string[]): Record<string, unknown> {
  const tilstand: unknown = window.history.state
  return { ...(tilstand && typeof tilstand === 'object' ? tilstand : {}), [INNGANGSVEI]: fra, [PLASS]: nr, [STI]: sti }
}

/**
 * Sidene over oppføringen som står nå: de som er lagret ved den, eller for en
 * oppføring fra før appen lagret dem, siden brukeren kom fra (når den kan
 * stå over) og standardplassen.
 */
function stiNaa(rute: Rute): string[] {
  const lagret = lagretSti()
  if (lagret) return lagret
  const fra = inngangsvei()
  return fra ? stiTil(rute, [...standardsti(lesRute(fra)), fra]) : standardsti(rute)
}

/**
 * Merker oppføringen som står nå med inngangsveien, plassen og sidene over
 * den, om den ikke alt har dem. En ny oppføring står rett etter den appen
 * sist viste, og `sti` er sidene over den.
 */
function merk(fra: string | null, nr: number, sti: () => string[]): void {
  const vei = inngangsvei()
  const naa = plass()
  const lagret = lagretSti()
  if (vei === undefined || naa === undefined || lagret === undefined) {
    // En oppføring appen har sett før, får sidene over seg etter sin egen inngangsvei.
    const over = lagret ?? (vei === undefined ? sti() : stiNaa(lesRute(window.location.hash)))
    window.history.replaceState(medInngangsvei(vei === undefined ? fra : vei, naa ?? nr, over), '')
  }
  gjeldendePlass = plass() ?? nr
  gjeldendeSti = lagretSti() ?? []
}

/**
 * Plassen et bytte vakten mot ulagret arbeid alt har sluppet gjennom, går
 * til ({@link gaaOpp} med `vaktSpurt`), så `useRute` ikke spør en gang til.
 */
let sluppetTil: number | null = null

/**
 * Lukk og Escape: ett steg opp i hierarkiet fra siden som står
 * (`domain/hierarki.ts`), langs veien brukeren gikk, uansett hvilken side hen
 * sist var på. Nettleserens tilbakeknapp følger derimot historikken.
 *
 * Er siden over den samme som brukeren kom fra, går appen ett steg tilbake i
 * historikken, så den ikke fylles med de samme sidene om igjen. Ellers legges
 * siden over i historikken som en ny oppføring, så tilbakeknappen fortsatt går
 * til siden som ble lukket. Begge går gjennom vakten mot ulagret arbeid
 * (`navigasjonsvakt.ts`), som en lenke, med mindre den som lukker, alt har
 * spurt (`vaktSpurt`), som en arbeidsflate med et skjema der brukeren har
 * forkastet endringene: skjemaet er da fortsatt endret til det er borte.
 */
export function gaaOpp(rute: Rute = lesRute(window.location.hash), { vaktSpurt = false }: { vaktSpurt?: boolean } = {}): void {
  const opp = oppAdresse(rute, stiNaa(rute))
  if (inngangsvei() === opp.adresse) {
    sluppetTil = vaktSpurt ? gjeldendePlass - 1 : null
    window.history.back()
    return
  }
  sluppetTil = vaktSpurt ? gjeldendePlass + 1 : null
  // `useRute` ser den nye oppføringen ett steg fram, som en lenke.
  window.history.pushState(
    { [INNGANGSVEI]: window.location.hash || adresse(FORSIDE), [PLASS]: gjeldendePlass + 1, [STI]: opp.sti },
    '',
    opp.adresse,
  )
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

/** Adressen Lukk og Escape går til fra siden som står ({@link gaaOpp}), for «Tilbake til …». */
export function oppover(rute: Rute = lesRute(window.location.hash)): string {
  return oppAdresse(rute, stiNaa(rute)).adresse
}

/**
 * Skriver adressefeltet om til `hash` uten en ny oppføring i historikken, og
 * sier fra til appen som når adressen endres. I motsetning til
 * `location.replace` beholder oppføringen inngangsveien sin, så `tilbake`
 * ikke tror at siden ble åpnet fra en side i appen som ikke står der.
 */
export function erstattAdressen(hash: string): void {
  if (window.location.hash === hash) return
  window.history.replaceState(window.history.state, '', hash)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

/** Veien til en annen side, og veien tilbake. */
export type Ruteveier = [
  rute: Rute,
  gaaTil: (rute: Rute, valg?: { erstatt?: boolean }) => void,
  /** Lukk og Escape: ett steg opp i hierarkiet ({@link gaaOpp}). */
  opp: () => void,
]

/**
 * Ruten adressefeltet peker på, og veien til en annen. En gammel adresse til
 * en analytt tolkes med koblingene og katalogen i `grunnlag`.
 *
 * Adressefeltet er fasit: tilbake- og framknappene i nettleseren, et bokmerke
 * og en lenke åpnet i samme fane går alle gjennom `hashchange`, og appen
 * følger med. En ny rute legges i historikken, så tilbakeknappen går dit man
 * kom fra. Med `erstatt` skrives adressen om uten å legge noe i historikken,
 * for en adresse som bare skal følge med på noe som alt har skjedd.
 *
 * En direktelenke (`#/diskusjon/<id>`, `#/ide/<id>`, se `direktelenker/mal.ts`)
 * er ingen side: den gis til `onDirektelenke`, som finner ut hvor den fører,
 * og adressefeltet står på siden man var på (eller fortolkningen, når appen
 * ble åpnet med lenken) til den har funnet det.
 *
 * Hver oppføring i historikken husker adressen brukeren kom fra i appen
 * ({@link inngangsvei}). En oppføring appen lager selv, eller som kommer av en
 * lenke i appen, får siden brukeren sto på; den appen ble åpnet på, får
 * ingen. Den husker også sidene over seg i hierarkiet, etter veien brukeren
 * gikk. Tilstanden følger oppføringen, så tilbake- og framknappen og en
 * oppdatering av siden bevarer den. `opp` (Lukk og Escape) går ett steg opp i
 * hierarkiet, og sender aldri brukeren ut av appen.
 */
export function useRute(
  onDirektelenke?: (mal: Lenkemal) => void,
  grunnlag: Adressegrunnlag = { register: STOFFREGISTER },
): Ruteveier {
  const tolkning = useRef(grunnlag)
  tolkning.current = grunnlag
  // En direktelenke er ingen side; appen står på forsiden til den er fulgt.
  const [rute, setRute] = useState<Rute>(() =>
    malFraAdresse(window.location.hash) ? FORSIDE : lesRute(window.location.hash, grunnlag.register, grunnlag.katalog),
  )
  const gjeldende = useRef(rute)
  gjeldende.current = rute
  const tilLenke = useRef(onDirektelenke)
  tilLenke.current = onDirektelenke

  useEffect(() => {
    /** Følger en direktelenke i adressefeltet. Sant når det var en. */
    const folgLenke = () => {
      const mal = malFraAdresse(window.location.hash)
      if (!mal) return false
      window.history.replaceState(window.history.state, '', adresse(gjeldende.current))
      tilLenke.current?.(mal)
      return true
    }
    if (!folgLenke()) rettAdressen(tolkning.current)
    // Oppføringen appen ble åpnet på, har ingen side i appen foran seg.
    merk(null, 0, () => standardsti(gjeldende.current))
    /** Plassen appen går tilbake til etter et byttet en vakt stoppet, så den ikke spør igjen. */
    let vender: number | null = null
    /** Byttet brukeren har sagt ja til etter at vakten spurte. */
    let slipp = false
    const oppdater = () => {
      const nr = plass()
      if (vender !== null && nr === vender) {
        vender = null
        return
      }
      // Et skjema med endringer som ikke er lagret, stopper tilbake- og
      // framknappen og en lenke: appen går tilbake dit den sto, og spør.
      // En adresse som bare skrives om (samme plass), stoppes ikke.
      const steg = nr === undefined ? 1 : nr - gjeldendePlass
      const sluppet = sluppetTil !== null && nr === sluppetTil
      sluppetTil = null
      if (slipp || sluppet) slipp = false
      else if (steg !== 0 && stoppNavigasjon(() => {
          slipp = true
          window.history.go(steg)
        })) {
        vender = gjeldendePlass
        window.history.go(-steg)
        return
      }
      // En ny oppføring fra en lenke i appen eller adressefeltet: brukeren kom
      // fra siden som sto. En oppføring tilbake- eller framknappen går til, er
      // alt merket og beholder sin.
      const fra = adresse(gjeldende.current)
      const kjede = [...gjeldendeSti, fra]
      merk(fra, gjeldendePlass + 1, () => stiTil(lesRute(window.location.hash, tolkning.current.register, tolkning.current.katalog), kjede))
      if (folgLenke()) return
      rettAdressen(tolkning.current)
      setRute((forrige) => {
        const ny = lesRute(window.location.hash, tolkning.current.register, tolkning.current.katalog)
        return sammeRute(forrige, ny) ? forrige : ny
      })
    }
    window.addEventListener('hashchange', oppdater)
    return () => window.removeEventListener('hashchange', oppdater)
  }, [])

  const gaaTil = useCallback((ny: Rute, { erstatt = false }: { erstatt?: boolean } = {}) => {
    if (window.location.hash !== adresse(ny)) {
      if (erstatt) window.history.replaceState(window.history.state, '', adresse(ny))
      else {
        gjeldendePlass += 1
        const fra = adresse(gjeldende.current)
        gjeldendeSti = stiTil(ny, [...gjeldendeSti, fra])
        window.history.pushState(medInngangsvei(fra, gjeldendePlass, gjeldendeSti), '', adresse(ny))
      }
    }
    gjeldende.current = ny
    setRute((forrige) => (sammeRute(forrige, ny) ? forrige : ny))
  }, [])

  const opp = useCallback(() => gaaOpp(gjeldende.current), [])

  return [rute, gaaTil, opp]
}
