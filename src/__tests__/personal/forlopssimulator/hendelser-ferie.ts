/**
 * Forløpssimulatoren: hendelsene i ferieplanleggingen (docs/personal.md §6.6).
 *
 * - `onske`: medarbeideren legger inn et ferieønske (Ønske om fri) eller ferie
 *   selv, over flere dager, gjerne i sommerferien, jula og påska.
 * - `vurder`: en ferieansvarlig vurderer et ønske foreløpig, også delt opp.
 * - `bekreft`: den samlede bekreftelsen av vurderingene som vises.
 * - `omgjor`: et vedtak i arkivet omgjøres.
 * - `feriesak`: en oppfølgingssak i Endringer gjenopprettes eller avklares.
 * - `slettavslag`, `kvitter`: medarbeideren fjerner markeringen og beskjedene.
 * - `endreferie`: godkjent ferie endres i kalenderen (slettes, erstattes).
 */
import { erFeil, redigerer, sortert, visning } from './app'
import { erArbeidsdag, erMed, pluss } from './fasit'
import { aktive, sendKalender } from './hendelser-kalender'
import { tilfeldigFeriestart } from './app'
import type { Bilde } from './bilde'
import { hoppet, somUtfall, type Hendelse, type Hendelsestype, type Kontekst } from './typer'
import { type Navn } from './verden'

interface Onske {
  medarbeider: string
  art: 'onske' | 'ferie'
  fra: string
  til: string
  datoer: string[]
  vurdering: { id: string; revisjon: number; deler: { fra: string; til: string; vurdering?: 'godkjenn' | 'avvis' }[] } | null
}

/** De ferieansvarlige som er med i dag. */
const ansvarlige = (k: Kontekst): Navn[] => aktive(k).filter((n) => k.bilde.ferieansvarlige.includes(k.v.medarbeider.get(n)!))

/** En UUID laget av tallgeneratoren, så bekreftelsen har den samme nøkkelen i hver avspilling. */
function uuid(r: { heltall(min: number, maks: number): number }): string {
  const h = (n: number) => Array.from({ length: n }, () => r.heltall(0, 15).toString(16)).join('')
  return `${h(8)}-${h(4)}-4${h(3)}-8${h(3)}-${h(12)}`
}

const onskerFor = async (k: Kontekst, hvem: Navn) => {
  const svar = await k.v.rpc(hvem, 'personal_ferie', { fagmiljo: k.v.F })
  if (svar.error) return svar
  const navn = (o: Onske) => k.v.navn.get(o.medarbeider) ?? ''
  return (svar.data as { onsker: Onske[] }).onsker.slice().sort((a, b) => a.fra.localeCompare(b.fra) || navn(a).localeCompare(navn(b)) || a.art.localeCompare(b.art))
}

// --- onske --------------------------------------------------------------------------------------

export const onske: Hendelsestype = {
  vekt: 10,
  lag(r, k) {
    const folk = aktive(k)
    if (!folk.length) return null
    const hvem = r.velg(folk)
    return { t: 'onske', hvem, fra: tilfeldigFeriestart(r, k.bilde.iDag), dager: r.vektet([[1, 8], [2, 8], [3, 10], [5, 30], [8, 10], [10, 20], [15, 14]] as const), status: r.sjanse(0.75) ? 'onske-fri' : 'ferie', medHelg: r.sjanse(0.1) }
  },
  async utfor(h, k) {
    const mid = k.v.medarbeider.get(h.hvem!)
    if (!mid) return hoppet('medarbeideren finnes ikke')
    // Arbeidsdagene i spennet (som når en periode dras over dagene); av og til også helgen.
    const datoer: string[] = []
    for (let d = h.fra as string; datoer.length < (h.dager as number) && d < pluss(h.fra as string, 40); d = pluss(d, 1)) if (erArbeidsdag(d) || h.medHelg) datoer.push(d)
    const vist = await visning(k.v, h.hvem!, datoer[0]!, datoer.at(-1)!)
    if (erFeil(vist)) return somUtfall(vist)
    const endringer = datoer.flatMap((dato) => {
      const her = vist.filter((x) => x.medarbeider === mid && x.dato === dato)
      // Dager som alt har noe, står urørt (ønsket legges bare på ledige dager).
      return her.length ? [] : [{ medarbeider: mid, dato, revisjon: null, status: h.status }]
    })
    if (!endringer.length) return hoppet('ingen ledige dager')
    const { svar, gjenta } = await sendKalender(k.v, h.hvem!, endringer, vist, k.bilde.iDag)
    return somUtfall(svar, { gjenta })
  },
}

// --- vurder -------------------------------------------------------------------------------------

export const vurder: Hendelsestype = {
  vekt: 9,
  lag(r, k) {
    const a = ansvarlige(k)
    if (!a.length) return null
    return {
      t: 'vurder', hvem: r.velg(a), nr: r.heltall(0, 60),
      // Hele ønsket, delt i to eller tre (del opp), eller tilbake til «Ikke vurdert».
      deler: r.vektet([[1, 60], [2, 28], [3, 12]] as const),
      valg: [0, 1, 2].map(() => r.vektet([['godkjenn', 55], ['avvis', 30], [null, 15]] as const)),
      snitt: [r.neste(), r.neste()],
      // Av og til sendes en foreldet revisjon (en annen ferieansvarlig har vurdert imens).
      foreldet: r.sjanse(0.05),
    }
  },
  async utfor(h, k) {
    const onsker = await onskerFor(k, h.hvem!)
    if (!Array.isArray(onsker)) return somUtfall(onsker)
    if (!onsker.length) return hoppet('ingen ønsker')
    const o = onsker[(h.nr as number) % onsker.length]!
    const valg = h.valg as ('godkjenn' | 'avvis' | null)[]
    const n = Math.min(h.deler as number, o.datoer.length)
    // Delene dekker dagene uten hull: snittene legges etter en av ønskets datoer.
    const snitt = [...new Set((h.snitt as number[]).slice(0, n - 1).map((x) => o.datoer[Math.min(o.datoer.length - 2, Math.floor(x * (o.datoer.length - 1)))]!))].sort()
    const deler: { fra: string; til: string; vurdering?: string }[] = []
    let fra = o.fra
    for (const [i, s] of [...snitt, o.til].entries()) {
      deler.push({ fra, til: s, ...(valg[i] ? { vurdering: valg[i]! } : {}) })
      fra = pluss(s, 1)
    }
    const revisjon = o.vurdering ? o.vurdering.revisjon - (h.foreldet ? 1 : 0) : h.foreldet ? 1 : null
    const kall = () => k.v.rpc(h.hvem!, 'personal_vurder_ferie', { fagmiljo: k.v.F, medarbeider: o.medarbeider, art: o.art, fra: o.fra, til: o.til, deler, revisjon })
    // De foreløpige vurderingene har ingen virkning i kalenderen (§6.6).
    return somUtfall(await kall(), {
      ferie: true,
      gjenta: kall,
      etterkontroll: (for_, etter) => (JSON.stringify(for_.oppforinger) === JSON.stringify(etter.oppforinger) && JSON.stringify(for_.godkjenninger) === JSON.stringify(etter.godkjenninger) ? [] : ['en foreløpig vurdering endret kalenderen eller godkjenningene']),
    })
  },
}

// --- bekreft ------------------------------------------------------------------------------------

/** Det bekreftelsen skal etterlate (§6.6): godkjente datoer har ferien og godkjenningen, avviste er uten registrering. */
function etterBekreftelse(k: Kontekst, for_: Bilde, etter: Bilde): string[] {
  const brudd: string[] = []
  const gamle = new Set(for_.vedtak.map((v) => v.id))
  const navn = (id: string) => k.v.navn.get(id) ?? id
  for (const v of etter.vedtak.filter((x) => !gamle.has(x.id))) {
    for (const d of v.datoer) {
      if (d < etter.iDag) continue
      const rader = etter.oppforinger.filter((r) => r.m === v.m && r.dato === d)
      if (v.beslutning === 'godkjent') {
        if (!rader.some((r) => r.status === 'ferie')) brudd.push(`${navn(v.m)} ${d}: godkjent, men datoen har ikke feriestatusen`)
        if (!etter.godkjenninger.some((g) => g.m === v.m && g.dato === d && g.vedtak === v.id)) brudd.push(`${navn(v.m)} ${d}: godkjent, men datoen har ingen godkjenning`)
      } else {
        if (rader.some((r) => r.status === 'ferie' || r.status === 'onske-fri')) brudd.push(`${navn(v.m)} ${d}: avvist, men registreringen står i kalenderen`)
        if (etter.godkjenninger.some((g) => g.m === v.m && g.dato === d)) brudd.push(`${navn(v.m)} ${d}: avvist, men datoen har en godkjenning`)
      }
    }
    if (v.beslutning === 'avvist' && !etter.avslag.some((a) => a.vedtak === v.id)) brudd.push(`${navn(v.m)}: avslaget ${v.fra}–${v.til} har ingen markering til medarbeideren`)
    if (!etter.beskjeder.some((b) => b.vedtak === v.id && b.m === v.m)) brudd.push(`${navn(v.m)}: vedtaket ${v.fra}–${v.til} ga ingen beskjed`)
  }
  return brudd
}

export const bekreft: Hendelsestype = {
  vekt: 5,
  lag(r, k) {
    const a = ansvarlige(k)
    if (!a.length || !k.bilde.vurderinger.length) return null
    return { t: 'bekreft', hvem: r.velg(a), nokkel: uuid(r), andel: r.sjanse(0.8) ? 1 : r.neste() }
  },
  async utfor(h, k) {
    const onsker = await onskerFor(k, h.hvem!)
    if (!Array.isArray(onsker)) return somUtfall(onsker)
    // Bekreftelsen gjelder vurderingene som vises (de med minst én vurdert del).
    const vurderte = onsker.filter((o) => o.vurdering?.deler.some((d) => d.vurdering))
    const med = vurderte.slice(0, Math.max(1, Math.ceil(vurderte.length * (h.andel as number))))
    if (!med.length) return hoppet('ingen vurderinger å bekrefte')
    const kall = () => k.v.rpc(h.hvem!, 'personal_bekreft_ferie', { fagmiljo: k.v.F, bekreftelse: h.nokkel, vurderinger: med.map((o) => ({ id: o.vurdering!.id, revisjon: o.vurdering!.revisjon })) })
    return somUtfall(await kall(), { ferie: true, gjenta: kall, etterkontroll: (for_, etter) => etterBekreftelse(k, for_, etter) })
  },
}

// --- omgjor -------------------------------------------------------------------------------------

interface Arkivvedtak {
  id: string
  medarbeider: string
  beslutning: 'godkjent' | 'avvist'
  fra: string
  datoer: string[]
  omgjorbare: string[]
  opphevet_kl: string | null
}

export const omgjor: Hendelsestype = {
  vekt: 3,
  lag(r, k) {
    const a = ansvarlige(k)
    if (!a.length || !k.bilde.vedtak.some((v) => !v.opphevet)) return null
    return { t: 'omgjor', hvem: r.velg(a), nr: r.heltall(0, 60), til: r.sjanse(0.55) ? 'motsatt' : 'ikke_vurdert' }
  },
  async utfor(h, k) {
    const iDag = k.bilde.iDag
    const svar = await k.v.rpc(h.hvem!, 'personal_ferie_arkiv', { fagmiljo: k.v.F, fra: pluss(iDag, -180), til: pluss(iDag, 365) })
    if (svar.error) return somUtfall(svar)
    const navn = (x: Arkivvedtak) => k.v.navn.get(x.medarbeider) ?? ''
    const vedtak = (svar.data as { vedtak: Arkivvedtak[] }).vedtak
      .filter((x) => !x.opphevet_kl && x.omgjorbare.length)
      .sort((a, b) => a.fra.localeCompare(b.fra) || navn(a).localeCompare(navn(b)) || a.beslutning.localeCompare(b.beslutning))
    if (!vedtak.length) return hoppet('ingen vedtak som kan omgjøres')
    const x = vedtak[(h.nr as number) % vedtak.length]!
    const beslutning = h.til === 'ikke_vurdert' ? 'ikke_vurdert' : x.beslutning === 'godkjent' ? 'avvist' : 'godkjent'
    const kall = () => k.v.rpc(h.hvem!, 'personal_omgjor_ferievedtak', { fagmiljo: k.v.F, vedtak: x.id, beslutning, datoer: x.omgjorbare })
    return somUtfall(await kall(), {
      ferie: true,
      gjenta: kall,
      notat: `${x.beslutning} → ${beslutning}`,
      etterkontroll: (for_, etter) => {
        const brudd = etterBekreftelse(k, for_, etter)
        const gammelt = etter.vedtak.find((v) => v.id === x.id)
        if (!gammelt?.opphevet) brudd.push('det omgjorte vedtaket står fortsatt som gjeldende')
        // Dagene omgjøringen ikke gjelder (endret siden eller passert), røres ikke.
        const rort = new Set(x.omgjorbare)
        const urort = (b: Bilde) => JSON.stringify(b.oppforinger.filter((r) => !(r.m === x.medarbeider && rort.has(r.dato))).map((r) => [r.id, r.status, r.fra, r.til, r.merknad]))
        if (urort(for_) !== urort(etter)) brudd.push('omgjøringen endret registreringer utenfor datoene den gjaldt')
        if (beslutning === 'ikke_vurdert')
          for (const d of x.omgjorbare) {
            if (etter.godkjenninger.some((g) => g.m === x.medarbeider && g.dato === d)) brudd.push(`${d}: tilbake til «Ikke vurdert», men godkjenningen står`)
          }
        return brudd
      },
    })
  },
}

// --- feriesak -----------------------------------------------------------------------------------

interface Vistsak {
  id: string
  medarbeider: string
  kl: string
  fjernet: string[]
  gjenopprettbare: string[]
  vedtak: { id: string; fra: string }
}

export const feriesak: Hendelsestype = {
  vekt: 4,
  lag(r, k) {
    const a = ansvarlige(k)
    if (!a.length || !k.bilde.saker.some((s) => !s.avklart)) return null
    return { t: 'feriesak', hvem: r.velg(a), nr: r.heltall(0, 30), gjor: r.sjanse(0.7) ? 'gjenopprett' : 'avklar' }
  },
  async utfor(h, k) {
    const svar = await k.v.rpc(h.hvem!, 'personal_ferie_saker', { fagmiljo: k.v.F })
    if (svar.error) return somUtfall(svar)
    const navn = (x: Vistsak) => k.v.navn.get(x.medarbeider) ?? ''
    const saker = (svar.data as Vistsak[]).slice().sort((a, b) => a.kl.localeCompare(b.kl) || navn(a).localeCompare(navn(b)) || a.fjernet.join().localeCompare(b.fjernet.join()))
    if (!saker.length) return hoppet('ingen åpne saker')
    const sak = saker[(h.nr as number) % saker.length]!
    if (h.gjor === 'gjenopprett' && sak.gjenopprettbare.length) {
      const kall = () => k.v.rpc(h.hvem!, 'personal_gjenopprett_feriesak', { fagmiljo: k.v.F, sak: sak.id, datoer: sak.gjenopprettbare })
      return somUtfall(await kall(), {
        ferie: true,
        gjenta: kall,
        notat: `gjenoppretter ${sak.gjenopprettbare.length} av ${sak.fjernet.length}`,
        etterkontroll: (for_, etter) => {
          const brudd: string[] = []
          // «Gjenopprett» legger ferien inn igjen, godkjent som før, på de ledige datoene fra i dag, og rører aldri andre datoer.
          for (const d of sak.gjenopprettbare) {
            if (!etter.oppforinger.some((r) => r.m === sak.medarbeider && r.dato === d && r.status === 'ferie')) brudd.push(`${d}: ferien er ikke lagt inn igjen`)
            if (!etter.godkjenninger.some((g) => g.m === sak.medarbeider && g.dato === d && g.vedtak === sak.vedtak.id)) brudd.push(`${d}: ferien er ikke godkjent som før`)
          }
          const rort = new Set(sak.gjenopprettbare)
          const urort = (b: Bilde) => b.oppforinger.filter((r) => !(r.m === sak.medarbeider && rort.has(r.dato))).map((r) => JSON.stringify([r.dato, k.v.navn.get(r.m), r.status, r.fra, r.til, r.merknad]))
          const [a, b] = [urort(for_), urort(etter)]
          const [sa, sb] = [new Set(a), new Set(b)]
          const ut = a.filter((x) => !sb.has(x))
          const inn = b.filter((x) => !sa.has(x))
          if (ut.length || inn.length) brudd.push(`gjenopprettingen (${sak.gjenopprettbare.join(', ')}) endret registreringer på andre datoer: ut ${ut.slice(0, 4).join(' ')} inn ${inn.slice(0, 4).join(' ')}`)
          const etterpa = etter.saker.find((x) => x.id === sak.id)
          const alle = sak.fjernet.every((d) => etterpa?.gjenopprettet.includes(d))
          if (etterpa && etterpa.avklart !== alle) brudd.push(`saken er ${etterpa.avklart ? 'avklart' : 'åpen'}, men ${alle ? 'alle' : 'ikke alle'} datoene er gjenopprettet`)
          return brudd
        },
      })
    }
    const kall = () => k.v.rpc(h.hvem!, 'personal_avklar_feriesak', { fagmiljo: k.v.F, sak: sak.id })
    return somUtfall(await kall(), { ferie: true, gjenta: kall, notat: 'avklart' })
  },
}

// --- slettavslag og kvitter ---------------------------------------------------------------------

export const slettavslag: Hendelsestype = {
  vekt: 2,
  lag(r, k) {
    const med = k.bilde.avslag.filter((a) => !a.slettet).map((a) => k.v.navn.get(a.m) as Navn).filter((n) => aktive(k).includes(n))
    if (!med.length) return null
    return { t: 'slettavslag', hvem: r.velg(med), nr: r.heltall(0, 10) }
  },
  async utfor(h, k) {
    const svar = await k.v.rpc(h.hvem!, 'personal_ferie_kalender', { fagmiljo: k.v.F })
    if (svar.error) return somUtfall(svar)
    const avslag = (svar.data as { avslag: { vedtak: string; datoer: string[] }[] }).avslag.slice().sort((a, b) => a.datoer.join().localeCompare(b.datoer.join()))
    if (!avslag.length) return hoppet('ingen avslag')
    const a = avslag[(h.nr as number) % avslag.length]!
    const kall = () => k.v.rpc(h.hvem!, 'personal_slett_ferieavslag', { fagmiljo: k.v.F, vedtak: a.vedtak })
    return somUtfall(await kall(), {
      ferie: true,
      gjenta: kall,
      etterkontroll: (for_, etter) => (JSON.stringify(for_.oppforinger) === JSON.stringify(etter.oppforinger) && JSON.stringify(for_.vedtak) === JSON.stringify(etter.vedtak) ? [] : ['å slette avslagsmarkeringen endret kalenderen eller vedtakene']),
    })
  },
}

export const kvitter: Hendelsestype = {
  vekt: 2,
  lag(r, k) {
    const med = k.bilde.beskjeder.filter((b) => !b.kvittert).map((b) => k.v.navn.get(b.m) as Navn).filter((n) => aktive(k).includes(n))
    if (!med.length) return null
    return { t: 'kvitter', hvem: r.velg(med) }
  },
  async utfor(h, k) {
    const svar = await k.v.rpc(h.hvem!, 'personal_feriebeskjeder', { fagmiljo: k.v.F })
    if (svar.error) return somUtfall(svar)
    const beskjeder = (svar.data as { beskjeder: { id: string }[] }).beskjeder.map((b) => b.id).sort()
    if (!beskjeder.length) return hoppet('ingen beskjeder')
    const kall = () => k.v.rpc(h.hvem!, 'personal_kvitter_feriebeskjeder', { fagmiljo: k.v.F, beskjeder })
    return somUtfall(await kall(), {
      ferie: true,
      gjenta: kall,
      etterkontroll: (for_, etter) => (JSON.stringify(for_.oppforinger) === JSON.stringify(etter.oppforinger) ? [] : ['kvitteringen endret kalenderen']),
    })
  },
}

// --- endreferie ---------------------------------------------------------------------------------

/**
 * Godkjent ferie endres i kalenderen: medarbeideren selv, en vaktplanansvarlig
 * eller en ferieansvarlig sletter en dag, erstatter den med en annen status
 * eller tar slutten av ferien. Databasen opphever godkjenningen og lager saken.
 */
export const endreferie: Hendelsestype = {
  vekt: 6,
  lag(r, k) {
    const fra = k.bilde.godkjenninger.filter((g) => g.dato >= k.bilde.iDag && erMed(k.bilde.perioder, g.m, g.dato))
    if (!fra.length) return null
    const g = r.velg(fra)
    const m = k.v.navn.get(g.m) as Navn
    const andre = aktive(k).filter(redigerer)
    const hvem = r.sjanse(0.6) || !andre.length ? m : r.velg(andre)
    if (!aktive(k).includes(hvem)) return null
    return { t: 'endreferie', hvem, m, dato: g.dato, gjor: r.vektet([['slett', 40], ['erstatt', 30], ['forkort', 20], ['merknad', 10]] as const), status: r.velg(['hjemmekontor', 'borte', 'mote', 'avspasering', 'onske-fri']) }
  },
  async utfor(h, k) {
    const mid = k.v.medarbeider.get(h.m as Navn)
    if (!mid) return hoppet('medarbeideren finnes ikke')
    const dato = h.dato as string
    const til = h.gjor === 'forkort' ? pluss(dato, 20) : dato
    const vist = await visning(k.v, h.hvem!, dato, til)
    if (erFeil(vist)) return somUtfall(vist)
    const mine = vist.filter((x) => x.medarbeider === mid)
    const ferie = sortert(mine.filter((x) => x.dato === dato && x.status === 'ferie'))[0]
    if (!ferie) return hoppet('datoen har ikke ferie lenger')
    let endringer: (Record<string, unknown> & { medarbeider: string; dato: string })[]
    if (h.gjor === 'forkort') {
      // Ferien slutter dagen før: alle de sammenhengende feriedagene fra datoen fjernes.
      const dager: typeof mine = []
      for (let d = dato; ; d = pluss(d, 1)) {
        const x = mine.find((y) => y.dato === d && y.status === 'ferie')
        if (x) dager.push(x)
        else if (erArbeidsdag(d) || d >= til) break
      }
      endringer = dager.map((x) => ({ medarbeider: mid, dato: x.dato, revisjon: x.revisjon, status: null }))
    } else if (h.gjor === 'merknad') {
      // Bare merknaden: godkjenningen beholdes (§6.6).
      endringer = [{ medarbeider: mid, dato, revisjon: ferie.revisjon, status: 'ferie', merknad: 'Hytta' }]
    } else endringer = [{ medarbeider: mid, dato, revisjon: ferie.revisjon, status: h.gjor === 'slett' ? null : h.status }]
    const { svar, gjenta } = await sendKalender(k.v, h.hvem!, endringer, vist, k.bilde.iDag)
    return somUtfall(svar, {
      gjenta,
      etterkontroll: (for_, etter) =>
        h.gjor === 'merknad' && for_.godkjenninger.some((g) => g.m === mid && g.dato === dato) && !etter.godkjenninger.some((g) => g.m === mid && g.dato === dato)
          ? [`${h.m} ${dato}: en endring av bare merknaden tok godkjenningen`]
          : [],
    })
  },
}

export const FERIEHENDELSER: Record<string, Hendelsestype> = { onske, vurder, bekreft, omgjor, feriesak, slettavslag, kvitter, endreferie }
export type { Hendelse }
