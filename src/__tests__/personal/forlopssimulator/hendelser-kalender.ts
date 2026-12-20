/**
 * Forløpssimulatoren: hendelsene i kalenderen og vaktplanen.
 *
 * - `status`: sett, legg til, bytt eller slett én status (celleformen og
 *   registreringsformen, alle statusene i pilotkatalogen, svarene på vaktvalget).
 * - `flervalg`: den samme statusen på flere medarbeidere eller dager i én kommando.
 * - `byttvakt`: to medarbeidere bytter vakt i én kommando.
 * - `fritak`: administrativt vaktfritak (lokal administrator).
 * - `kladdsett`, `kladdfjern`, `forslag`, `publiser`, `avbrytkladd`, `trekktilbake`.
 */
import { behandleFordeling } from '../../../personal/fordeling/endepunkt'
import { fordelingsoppsett, testtoken } from '../database'
import { EGNE, PLANLAGTE, erFeil, erVakt, iVeien, redigerer, sortert, tilfeldigDato, tilfeldigMerknad, tilfeldigTid, visKladd, visning, type Vist, type Vistkladd } from './app'
import { erArbeidsdag, erMed, kanStaSammen, nesteArbeidsdag, pluss, ukedag } from './fasit'
import type { Prng } from './prng'
import { hoppet, somUtfall, type Hendelse, type Hendelsestype, type Kontekst, type Utfall } from './typer'
import { ADMIN, KOLLEGER, PLANLEGGERE, type Navn, type Rpcsvar, type Verden } from './verden'

type Endring = Record<string, unknown> & { medarbeider: string; dato: string }

/** Medarbeiderne som er med i kalenderen i dag. */
export function aktive(k: Kontekst): Navn[] {
  return [...k.v.medarbeider.entries()].filter(([, id]) => erMed(k.bilde.perioder, id, k.bilde.iDag)).map(([n]) => n)
}
export const aktivePlanleggere = (k: Kontekst): Navn[] => aktive(k).filter(redigerer)
export const aktiveKolleger = (k: Kontekst): Navn[] => aktive(k).filter((n) => !redigerer(n))

/**
 * Sender en endring av kalenderen slik appen gjør for aktøren: kollegaen med
 * `personal_endre_kalender`, de som redigerer kalenderen med
 * `personal_endre_kalender_med_kladd` og kladdcellene endringen tar ut, og en
 * vakt etter det publiserte (eller i en celle som alt er i kladden) til kladden.
 */
export async function sendKalender(v: Verden, aktor: Navn, endringer: Endring[], rader: readonly Vist[], iDag: string): Promise<{ svar: Rpcsvar; gjenta?: () => Promise<Rpcsvar> }> {
  const medGjenta = (kall: () => Promise<Rpcsvar>) => ({ gjenta: kall })
  if (!redigerer(aktor)) {
    const kall = () => v.rpc(aktor, 'personal_endre_kalender', { fagmiljo: v.F, endringer })
    return { svar: await kall(), ...medGjenta(kall) }
  }
  const kladd = await visKladd(v, aktor)
  const celler = kladd?.kladd?.celler ?? []
  const kladdcelle = (e: Endring) => celler.find((c) => c.medarbeider === e.medarbeider && c.dato === e.dato)
  const radFor = (e: Endring) => rader.find((x) => x.id === e.oppforing)
  const dagens = (e: Endring) => rader.filter((x) => x.medarbeider === e.medarbeider && x.dato === e.dato)
  const iKladdensRom = (d: string) => !!kladd?.kladd?.tillatPublisert && d >= kladd.kladd.fra && d <= kladd.kladd.til
  const gjelderVakt = (e: Endring) => erVakt(e.status as string | null) || (e.oppforing ? erVakt(radFor(e)?.status) : e.oppforing === undefined && dagens(e).some((x) => erVakt(x.status)))
  const tilKladd = (e: Endring) =>
    gjelderVakt(e) && e.dato >= iDag && (kladd?.publisertTil == null || e.dato > kladd.publisertTil || !!kladdcelle(e) || iKladdensRom(e.dato)) && e.fritak === undefined

  if (endringer.some(tilKladd)) {
    // Kladden har én celle per medarbeider og dag: den nye vakten med registreringene den erstatter.
    const kladdendringer = endringer.map((e) => {
      const c = kladdcelle(e)
      const her = dagens(e)
      if (e.status === null) {
        // En vakt som fjernes: kladdcellen tas ut, eller den operative vakten fjernes i kladden.
        if (c) return { medarbeider: e.medarbeider, dato: e.dato, revisjon: c.revisjon, fjern: true }
        const vakt = radFor(e) ?? her.find((x) => erVakt(x.status))
        return { medarbeider: e.medarbeider, dato: e.dato, revisjon: null, status: null, erstatter: vakt ? [{ oppforing: vakt.id, revisjon: vakt.revisjon }] : [] }
      }
      const ut = e.oppforing ? her.filter((x) => x.id === e.oppforing) : iVeien(her, e.status as string)
      const felles = { medarbeider: e.medarbeider, dato: e.dato, revisjon: c?.revisjon ?? null, status: e.status, ...(e.tid ? { tid: e.tid } : {}), ...(e.merknad ? { merknad: e.merknad } : {}) }
      return her.length <= 1 && ut.length === her.length ? { ...felles, erstatter_revisjon: her[0]?.revisjon ?? null } : { ...felles, erstatter: ut.map((x) => ({ oppforing: x.id, revisjon: x.revisjon })) }
    })
    const kall = () => v.rpc(aktor, 'personal_endre_kladd', { fagmiljo: v.F, endringer: kladdendringer })
    return { svar: await kall(), ...medGjenta(kall) }
  }

  // Operativt: kladdcellene i de berørte cellene som ikke lenger kan ligge over dagen, tas ut.
  const berort = new Map<string, Endring[]>()
  for (const e of endringer) berort.set(`${e.medarbeider}|${e.dato}`, [...(berort.get(`${e.medarbeider}|${e.dato}`) ?? []), e])
  const kladd_ut: { medarbeider: string; dato: string; revisjon: number }[] = []
  for (const [nokkel, es] of berort) {
    const c = celler.find((x) => `${x.medarbeider}|${x.dato}` === nokkel)
    if (!c || c.dato < iDag) continue
    if (es.every((e) => e.fritak !== undefined && e.status === undefined)) continue
    const her = rader.filter((x) => `${x.medarbeider}|${x.dato}` === nokkel)
    const celleform = es.some((e) => e.oppforing === undefined)
    const rort = new Set(es.map((e) => e.oppforing).filter((x): x is string => typeof x === 'string'))
    const igjen = celleform ? [] : her.filter((x) => !rort.has(x.id)).map((x) => x.status)
    const nye = es.filter((e) => typeof e.status === 'string').map((e) => e.status as string)
    const erstattet = new Set((c.erstatter_alle ?? (c.erstatter ? [c.erstatter] : [])).map((x) => x.id))
    const erstattetRort = celleform ? erstattet.size > 0 : [...erstattet].some((id) => rort.has(id))
    const kladdstatus = c.ny?.status
    const kanLigge = !erstattetRort && !c.konflikt && (!kladdstatus || [...igjen.filter((_, i) => !erstattet.has(her.filter((x) => !rort.has(x.id))[i]!.id)), ...nye].every((s) => kanStaSammen(s, kladdstatus)))
    if (!kanLigge) kladd_ut.push({ medarbeider: c.medarbeider, dato: c.dato, revisjon: c.revisjon })
  }
  const kall = () => v.rpc(aktor, 'personal_endre_kalender_med_kladd', { fagmiljo: v.F, endringer, kladd_ut, kladd_inn: [] })
  return { svar: await kall(), ...medGjenta(kall) }
}

/** Fritaksrevisjonen følger med for den som ser fritaket (lokal administrator). */
const medFritaksrevisjon = (aktor: Navn, rad: Vist | undefined) => (aktor === ADMIN && rad?.fritak_revisjon !== undefined ? { fritak_revisjon: rad.fritak_revisjon } : {})

// --- status -----------------------------------------------------------------------------------

interface Statushendelse extends Hendelse {
  t: 'status'
  hvem: Navn
  m: Navn
  dato: string
  form: 'celle' | 'legg' | 'bytt' | 'slett' | 'erstatt'
  status?: string
  tid?: { start: number; end: number }
  merknad?: string
  nr?: number
}

export const status: Hendelsestype = {
  vekt: 30,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    // To av tre endringer er en kollegas egne; resten gjør de som redigerer kalenderen, for seg selv eller andre.
    const egen = r.sjanse(0.66)
    const hvem = egen ? r.velg(folk) : r.velg(aktivePlanleggere(k).length ? aktivePlanleggere(k) : folk)
    let m = egen || r.sjanse(0.2) ? hvem : r.velg(folk)
    let dato = tilfeldigDato(r, k.bilde.iDag, { fortid: redigerer(hvem) })
    const form = r.vektet([['celle', 30], ['legg', 22], ['bytt', 14], ['slett', 18], ['erstatt', 16]] as const)
    if (form === 'bytt' || form === 'slett' || (form === 'legg' && r.sjanse(0.6))) {
      // Det som endres, slettes eller får en status til, finnes oftest fra før: velg blant registreringene aktøren kan endre.
      const mid = k.v.medarbeider.get(m)
      const mulige = k.bilde.oppforinger.filter((x) => (egen ? x.m === mid : true) && x.dato >= pluss(k.bilde.iDag, redigerer(hvem) ? -10 : 0) && x.dato <= pluss(k.bilde.iDag, 120))
      if (mulige.length) {
        const x = r.velg(mulige)
        m = k.v.navn.get(x.m) as Navn
        dato = x.dato
      }
    }
    const valg = redigerer(hvem) && !egen ? PLANLAGTE : EGNE
    return {
      t: 'status', hvem, m, dato, form,
      ...(form === 'slett' ? {} : { status: r.vektet(valg) }),
      ...(form === 'slett' ? {} : { tid: tilfeldigTid(r), merknad: tilfeldigMerknad(r) }),
      nr: r.heltall(0, 3),
    } satisfies Statushendelse
  },
  async utfor(h0, k) {
    const h = h0 as Statushendelse
    const mid = k.v.medarbeider.get(h.m)
    if (!mid) return hoppet('medarbeideren finnes ikke')
    const vist = await visning(k.v, h.hvem, h.dato, h.dato)
    if (erFeil(vist)) return somUtfall(vist, { notat: 'kalenderen kunne ikke leses' })
    const her = sortert(vist.filter((x) => x.medarbeider === mid))
    const innhold = { ...(h.tid ? { tid: h.tid } : {}), ...(h.merknad ? { merknad: h.merknad } : {}) }
    const valgt = her.length ? her[(h.nr ?? 0) % her.length] : undefined
    let endringer: Endring[]
    switch (h.form) {
      case 'celle':
        if (her.length > 1) return hoppet('dagen har flere statuser (celleformen brukes ikke)')
        endringer = [{ medarbeider: mid, dato: h.dato, revisjon: her[0]?.revisjon ?? null, status: h.status, ...innhold, ...medFritaksrevisjon(h.hvem, her[0]) }]
        break
      case 'legg':
        endringer = [{ medarbeider: mid, dato: h.dato, oppforing: null, revisjon: null, status: h.status, ...innhold }]
        break
      case 'bytt':
        if (!valgt) return hoppet('ingen registrering å endre')
        endringer = [{ medarbeider: mid, dato: h.dato, oppforing: valgt.id, revisjon: valgt.revisjon, status: h.status, ...innhold, ...medFritaksrevisjon(h.hvem, valgt) }]
        break
      case 'slett':
        if (!valgt) return hoppet('ingen registrering å slette')
        endringer =
          her.length === 1 && (h.nr ?? 0) % 2 === 0
            ? [{ medarbeider: mid, dato: h.dato, revisjon: valgt.revisjon, status: null, ...medFritaksrevisjon(h.hvem, valgt) }]
            : [{ medarbeider: mid, dato: h.dato, oppforing: valgt.id, revisjon: valgt.revisjon, status: null, ...medFritaksrevisjon(h.hvem, valgt) }]
        break
      case 'erstatt': {
        // «Bytt» i statusboblen: det som ikke kan stå sammen med den nye statusen, fjernes i samme kommando (bekreftet).
        const ut = iVeien(her, h.status!)
        endringer =
          her.length <= 1
            ? [{ medarbeider: mid, dato: h.dato, revisjon: her[0]?.revisjon ?? null, status: h.status, ...innhold, ...medFritaksrevisjon(h.hvem, her[0]) }]
            : [
                ...ut.map((x) => ({ medarbeider: mid, dato: h.dato, oppforing: x.id, revisjon: x.revisjon, status: null, ...medFritaksrevisjon(h.hvem, x) })),
                { medarbeider: mid, dato: h.dato, oppforing: null, revisjon: null, status: h.status, ...innhold },
              ]
        break
      }
    }
    const { svar, gjenta } = await sendKalender(k.v, h.hvem, endringer, vist, k.bilde.iDag)
    return somUtfall(svar, { gjenta })
  },
}

// --- flervalg ---------------------------------------------------------------------------------

interface Flervalg extends Hendelse {
  t: 'flervalg'
  hvem: Navn
  celler: { m: Navn; dato: string }[]
  status: string | null
  merknad?: string
}

export const flervalg: Hendelsestype = {
  vekt: 6,
  lag(r, k) {
    const folk = aktive(k)
    const planleggere = aktivePlanleggere(k)
    if (!folk.length) return null
    const egen = r.sjanse(0.4) || !planleggere.length
    const hvem = egen ? r.velg(folk) : r.velg(planleggere)
    const start = tilfeldigDato(r, k.bilde.iDag)
    const celler: { m: Navn; dato: string }[] = []
    if (egen || r.sjanse(0.5)) {
      // Flere dager for én medarbeider (dra over dagene), også over en helg.
      const m = egen ? hvem : r.velg(folk)
      const n = r.heltall(2, 8)
      for (let i = 0; i < n; i++) {
        const d = pluss(start, i)
        if (erArbeidsdag(d) || r.sjanse(0.1)) celler.push({ m, dato: d })
      }
    } else {
      for (const m of r.utvalg(folk, r.heltall(2, 5))) celler.push({ m, dato: start })
    }
    if (!celler.length) return null
    const status = r.sjanse(0.15) ? null : r.vektet(egen ? EGNE : PLANLAGTE.filter(([s]) => !erVakt(s) || !egen))
    return { t: 'flervalg', hvem, celler, status, merknad: tilfeldigMerknad(r, 0.15) } satisfies Flervalg
  },
  async utfor(h0, k) {
    const h = h0 as Flervalg
    const datoer = h.celler.map((c) => c.dato).sort()
    const vist = await visning(k.v, h.hvem, datoer[0]!, datoer.at(-1)!)
    if (erFeil(vist)) return somUtfall(vist)
    const endringer: Endring[] = []
    for (const c of h.celler) {
      const mid = k.v.medarbeider.get(c.m)
      if (!mid) continue
      const her = sortert(vist.filter((x) => x.medarbeider === mid && x.dato === c.dato))
      if (h.status === null) {
        for (const x of her) endringer.push(her.length === 1 ? { medarbeider: mid, dato: c.dato, revisjon: x.revisjon, status: null, ...medFritaksrevisjon(h.hvem, x) } : { medarbeider: mid, dato: c.dato, oppforing: x.id, revisjon: x.revisjon, status: null, ...medFritaksrevisjon(h.hvem, x) })
      } else if (her.length <= 1) {
        endringer.push({ medarbeider: mid, dato: c.dato, revisjon: her[0]?.revisjon ?? null, status: h.status, ...(h.merknad ? { merknad: h.merknad } : {}), ...medFritaksrevisjon(h.hvem, her[0]) })
      } else {
        for (const x of iVeien(her, h.status)) endringer.push({ medarbeider: mid, dato: c.dato, oppforing: x.id, revisjon: x.revisjon, status: null, ...medFritaksrevisjon(h.hvem, x) })
        endringer.push({ medarbeider: mid, dato: c.dato, oppforing: null, revisjon: null, status: h.status, ...(h.merknad ? { merknad: h.merknad } : {}) })
      }
    }
    if (!endringer.length) return hoppet('ingenting å endre')
    const { svar, gjenta } = await sendKalender(k.v, h.hvem, endringer, vist, k.bilde.iDag)
    return somUtfall(svar, { gjenta })
  },
}

// --- byttvakt ---------------------------------------------------------------------------------

interface Byttvakt extends Hendelse {
  t: 'byttvakt'
  hvem: Navn
  /** «Den n-te» vakten fra i dag i den publiserte planen, og den m-te andre vakten å bytte med. */
  a: number
  b: number
  /** `dag`: to vakter samme dag bytter plass. `dager`: samme vakttype på to ulike dager. */
  slag: 'dag' | 'dager'
}

export const byttvakt: Hendelsestype = {
  vekt: 4,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    if (!planleggere.length) return null
    return { t: 'byttvakt', hvem: r.velg(planleggere), a: r.heltall(0, 40), b: r.heltall(0, 40), slag: r.sjanse(0.5) ? 'dag' : 'dager' } satisfies Byttvakt
  },
  async utfor(h0, k) {
    const h = h0 as Byttvakt
    const iDag = k.bilde.iDag
    const vist = await visning(k.v, h.hvem, iDag, pluss(iDag, 60))
    if (erFeil(vist)) return somUtfall(vist)
    const vakter = vist.filter((x) => x.status === 'vakt1' || x.status === 'vakt2').sort((x, y) => x.dato.localeCompare(y.dato) || x.status.localeCompare(y.status))
    if (vakter.length < 2) return hoppet('for få publiserte vakter')
    const en = vakter[h.a % vakter.length]!
    const andre = vakter.filter((x) => x.id !== en.id && x.medarbeider !== en.medarbeider && (h.slag === 'dag' ? x.dato === en.dato : x.dato !== en.dato && x.status === en.status))
    if (!andre.length) return hoppet('ingen vakt å bytte med')
    const to = andre[h.b % andre.length]!
    // Hver tar den andres vakt: fire endringer i registreringsformen (de to gamle ut, de to nye inn).
    const endringer: Endring[] = [
      { medarbeider: en.medarbeider, dato: en.dato, oppforing: en.id, revisjon: en.revisjon, status: null },
      { medarbeider: to.medarbeider, dato: to.dato, oppforing: to.id, revisjon: to.revisjon, status: null },
      { medarbeider: to.medarbeider, dato: en.dato, oppforing: null, revisjon: null, status: en.status },
      { medarbeider: en.medarbeider, dato: to.dato, oppforing: null, revisjon: null, status: to.status },
    ]
    const kall = () => k.v.rpc(h.hvem, 'personal_endre_kalender_med_kladd', { fagmiljo: k.v.F, endringer, kladd_ut: [], kladd_inn: [] })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

// --- fritak -----------------------------------------------------------------------------------

interface Fritak extends Hendelse {
  t: 'fritak'
  nr: number
  gi: boolean
}

export const fritak: Hendelsestype = {
  vekt: 2,
  lag(r, k) {
    if (!aktive(k).includes(ADMIN)) return null
    return { t: 'fritak', hvem: ADMIN, nr: r.heltall(0, 60), gi: r.sjanse(0.7) } satisfies Fritak
  },
  async utfor(h0, k) {
    const h = h0 as Fritak
    const iDag = k.bilde.iDag
    const vist = await visning(k.v, ADMIN, pluss(iDag, -10), pluss(iDag, 120))
    if (erFeil(vist)) return somUtfall(vist)
    const borte = vist.filter((x) => x.status === 'borte' && !!x.fritak !== h.gi).sort((a, b) => a.dato.localeCompare(b.dato) || a.revisjon - b.revisjon)
    if (!borte.length) return hoppet('ingen Borte å gi eller ta fritak på')
    const x = borte[h.nr % borte.length]!
    const kall = () => k.v.rpc(ADMIN, 'personal_sett_fritak', { fagmiljo: k.v.F, medarbeider: x.medarbeider, dato: x.dato, fritak: h.gi, forventet_revisjon: x.revisjon, forventet_fritak_revisjon: x.fritak_revisjon })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

// --- kladden ----------------------------------------------------------------------------------

interface Kladdsett extends Hendelse {
  t: 'kladdsett'
  hvem: Navn
  m: Navn
  dato: string
  status: string
}

/** En arbeidsdag etter det publiserte (der vaktene hører til kladden). */
function upublisertDag(r: Prng, k: Kontekst): string {
  const fra = k.bilde.publisertTil && k.bilde.publisertTil >= k.bilde.iDag ? pluss(k.bilde.publisertTil, 1) : k.bilde.iDag
  return nesteArbeidsdag(pluss(fra, r.heltall(0, 20)))
}

export const kladdsett: Hendelsestype = {
  vekt: 8,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    const folk = aktive(k)
    if (!planleggere.length || !folk.length) return null
    const dato = upublisertDag(r, k)
    // Referenten fordeles på torsdager (§6.4); ellers vaktene.
    const status = ukedag(dato) === 3 && r.sjanse(0.3) ? 'referent' : r.velg(['vakt1', 'vakt2'])
    return { t: 'kladdsett', hvem: r.velg(planleggere), m: r.velg(folk), dato, status } satisfies Kladdsett
  },
  async utfor(h0, k) {
    const h = h0 as Kladdsett
    const mid = k.v.medarbeider.get(h.m)
    if (!mid) return hoppet('medarbeideren finnes ikke')
    const vist = await visning(k.v, h.hvem, h.dato, h.dato)
    if (erFeil(vist)) return somUtfall(vist)
    const { svar, gjenta } = await sendKalender(k.v, h.hvem, [{ medarbeider: mid, dato: h.dato, oppforing: null, revisjon: null, status: h.status }], vist, k.bilde.iDag)
    return somUtfall(svar, { gjenta })
  },
}

interface Kladdfjern extends Hendelse {
  t: 'kladdfjern'
  hvem: Navn
  nr: number
}

export const kladdfjern: Hendelsestype = {
  vekt: 2,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    if (!planleggere.length || !k.bilde.kladdceller.length) return null
    return { t: 'kladdfjern', hvem: r.velg(planleggere), nr: r.heltall(0, 200) } satisfies Kladdfjern
  },
  async utfor(h0, k) {
    const h = h0 as Kladdfjern
    const kladd = await visKladd(k.v, h.hvem)
    const celler = (kladd?.kladd?.celler ?? []).slice().sort((a, b) => a.dato.localeCompare(b.dato) || a.revisjon - b.revisjon)
    if (!celler.length) return hoppet('kladden er tom')
    const c = celler[h.nr % celler.length]!
    const kall = () => k.v.rpc(h.hvem, 'personal_endre_kladd', { fagmiljo: k.v.F, endringer: [{ medarbeider: c.medarbeider, dato: c.dato, revisjon: c.revisjon, fjern: true }] })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

interface Forslag extends Hendelse {
  t: 'forslag'
  hvem: Navn
  fra: string
  til: string
  modus: 'new' | 'repair'
}

export const forslag: Hendelsestype = {
  vekt: 3,
  direkte: true,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    if (!planleggere.length) return null
    const fra = upublisertDag(r, k)
    return { t: 'forslag', hvem: r.velg(planleggere), fra, til: pluss(fra, r.velg([4, 11, 18, 25])), modus: r.sjanse(0.7) ? 'new' : 'repair' } satisfies Forslag
  },
  async utfor(h0, k) {
    const h = h0 as Forslag
    const kladd = await visKladd(k.v, h.hvem)
    // Et nytt forslag må dekke hele kladden fra i dag (appen utvider perioden til kladden).
    const iDag = k.bilde.iDag
    const fra = kladd?.kladd ? [h.fra, kladd.kladd.fra < iDag ? iDag : kladd.kladd.fra].sort()[0]! : h.fra
    const til = kladd?.kladd ? [h.til, kladd.kladd.til].sort()[1]! : h.til
    const kropp = { fagmiljo: k.v.F, fra, til, modus: h.modus, forventetRevisjon: kladd?.kladd?.revisjon ?? null, ...(kladd?.kladd?.tillatPublisert ? { tillatPublisert: true } : {}) }
    const r = await behandleFordeling(
      new Request('http://lokal/api/personal-fordeling', { method: 'POST', headers: { authorization: `Bearer ${testtoken(k.v.konto[h.hvem])}` }, body: JSON.stringify(kropp) }),
      {},
      fordelingsoppsett(k.v.p),
    )
    const svar = (await r.json()) as { feil?: string }
    return r.status === 200 ? { type: 'ok', notat: `forslag ${fra}–${til}` } : { type: 'avvist', kode: String(r.status), melding: svar.feil ?? '' }
  },
}

interface Publiser extends Hendelse {
  t: 'publiser'
  hvem: Navn
}

export const publiser: Hendelsestype = {
  vekt: 3,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    if (!planleggere.length || !k.bilde.kladd) return null
    return { t: 'publiser', hvem: r.velg(planleggere) } satisfies Publiser
  },
  async utfor(h0, k) {
    const h = h0 as Publiser
    const kladd = await visKladd(k.v, h.hvem)
    if (!kladd?.kladd) return hoppet('ingen kladd')
    const forsok = (udekket: number) => k.v.rpc(h.hvem, 'personal_publiser_kladd', { fagmiljo: k.v.F, forventet_revisjon: kladd.kladd!.revisjon, bekreftet_udekket: udekket })
    let udekket = 0
    let svar = await forsok(0)
    // Appen viser antallet udekkede plasser og ber om bekreftelse (PT428); så sendes det på nytt.
    if (svar.error?.code === 'PT428') {
      udekket = (JSON.parse(svar.error.details ?? '{}') as { udekket: number }).udekket
      svar = await forsok(udekket)
    }
    return somUtfall(svar, { gjenta: () => forsok(udekket) })
  },
}

export const avbrytkladd: Hendelsestype = {
  vekt: 0.6,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    if (!planleggere.length || !k.bilde.kladd) return null
    return { t: 'avbrytkladd', hvem: r.velg(planleggere) }
  },
  async utfor(h, k) {
    const kladd = await visKladd(k.v, h.hvem!)
    if (!kladd?.kladd) return hoppet('ingen kladd')
    const kall = () => k.v.rpc(h.hvem!, 'personal_avbryt_kladd', { fagmiljo: k.v.F, forventet_revisjon: kladd.kladd!.revisjon })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

export const trekktilbake: Hendelsestype = {
  vekt: 1.2,
  lag(r, k) {
    const planleggere = aktivePlanleggere(k)
    if (!planleggere.length || !k.bilde.publiseringer.length) return null
    return { t: 'trekktilbake', hvem: r.velg(planleggere) }
  },
  async utfor(h, k) {
    const kladd: Vistkladd | null = await visKladd(k.v, h.hvem!)
    if (!kladd?.sistePublisering) return hoppet('ingen publisering som kan trekkes tilbake')
    const kall = () => k.v.rpc(h.hvem!, 'personal_trekk_tilbake', { fagmiljo: k.v.F, publisering: kladd.sistePublisering!.id })
    return somUtfall(await kall(), { gjenta: kall })
  },
}

export const KALENDERHENDELSER: Record<string, Hendelsestype> = { status, flervalg, byttvakt, fritak, kladdsett, kladdfjern, forslag, publiser, avbrytkladd, trekktilbake }
export type { Utfall }
export { KOLLEGER, PLANLEGGERE }
