/**
 * Aktivitetenes del av den samlede endringshistorikken i kalenderen (#957 §4,
 * docs/personal-aktiviteter.md §15): endringene av de felles aktivitetene i
 * tidsrommet oversikten viser, som de samme hendelsene historikken for én
 * aktivitet har, og raden for en slik hendelse.
 *
 * Føringene leses av `personal_aktivitetsendringer`: alle for den lokale
 * administratoren, og for andre bare endringene av delene de eier. En
 * vaktplanansvarlig ser altså ikke mer av aktivitetene her enn ellers. Er
 * aktivitetene slått av eller lesingen nektet, er det ingen aktiviteter i
 * oversikten; statusene vises som før.
 */
import { aktivitetsoversikt, type Aktivitetsloggrad, type Aktivitetsoversiktshendelse } from '@delt/personal/aktivitetshistorikk'
import type { Oversiktsart } from '@delt/personal/historikk'
import { MAKS_OVERSIKTSLINJER, OVERSIKTSART, tidsrom } from '../historikk/historikktekst'
import { KIkon, Knapp } from '../kalender/deler'
import { erBortfalt, hentAktivitetsendringer, type Aktivitetsendringer } from './api'
import { bildetekst, endringslinjer, gjeldendeRad, gjelderdatoer, hendelsesverb, hvem, oversiktsart, verbtekst, type Aktivitetstekstgrunnlag, type Aktivitetsverb } from './historikktekst'
import { kategoriikon } from './visning'

export const INGEN_AKTIVITETSENDRINGER: Aktivitetsendringer = { rader: [], revisjoner: {} }

/**
 * Endringene av aktivitetene gjort fra og med `klFra` til, men ikke med, `klTil`. Finnes ikke aktivitetene for den
 * innloggede (lenger), er svaret tomt.
 */
export const hentOversiktsaktiviteter = (fagmiljo: string, klFra: string, klTil: string): Promise<Aktivitetsendringer> =>
  hentAktivitetsendringer(fagmiljo, klFra, klTil).catch((feil: unknown) => (erBortfalt(feil) ? INGEN_AKTIVITETSENDRINGER : Promise.reject(feil)))

/** En hendelse for en aktivitet i oversikten, med det filtrene og raden trenger. */
export interface Oversiktsaktivitet {
  h: Aktivitetsoversiktshendelse
  verb: Aktivitetsverb
  /** Opprettet, endret, slettet eller gjenopprettet. */
  art: Oversiktsart
  /** Den som gjorde endringen (den siste føringen i hendelsen); `null` når kontoen er slettet. */
  aktor: Aktivitetsloggrad['aktor']
}

/**
 * Hendelsene av sidene som er hentet (nyest først), og revisjonen hver aktivitet har nå: den høyeste som er lest,
 * siden sidene kan være hentet til ulik tid.
 */
export function oversiktsaktiviteter(sider: readonly Aktivitetsendringer[]): { hendelser: Oversiktsaktivitet[]; revisjoner: ReadonlyMap<string, number> } {
  const revisjoner = new Map<string, number>()
  for (const side of sider) for (const [rot, r] of Object.entries(side.revisjoner)) revisjoner.set(rot, Math.max(r, revisjoner.get(rot) ?? r))
  const hendelser = aktivitetsoversikt(sider.flatMap((s) => s.rader)).map((h): Oversiktsaktivitet => {
    const verb = hendelsesverb(h.hendelse, h.versjoner)
    return { h, verb, art: oversiktsart(verb, h.hendelse), aktor: h.hendelse.etter.rad?.aktor ?? null }
  })
  return { hendelser, revisjoner }
}

/** Aktiviteten slik hendelsen etterlot den, eller slik den sto når den ble slettet. */
const bildeFor = ({ hendelse }: Aktivitetsoversiktshendelse) => (hendelse.etter.bilde.length ? hendelse.etter.bilde : hendelse.foer.bilde)

/** Navnet på aktiviteten i hendelsen. */
export const aktivitetstittel = (h: Aktivitetsoversiktshendelse, g: Aktivitetstekstgrunnlag): string => bildetekst(bildeFor(h), g).tittel

/**
 * Én hendelse for en aktivitet i oversikten: aktiviteten, hva som ble endret og datoene det gjelder, og hvem som
 * gjorde det når. «Vis historikk» åpner historikken for aktiviteten, der tidligere versjoner gjenopprettes.
 */
export function Aktivitetsendringsrad({ rad, g, onApne }: { rad: Oversiktsaktivitet; g: Aktivitetstekstgrunnlag; onApne: (rot: string, tittel: string) => void }) {
  const { h, verb, art } = rad
  const { foer, etter, ledd } = h.hendelse
  const bilde = bildeFor(h)
  const tekst = bildetekst(bilde, g)
  const kategori = gjeldendeRad(bilde, g.iDag)?.kategori
  // Det som ble endret; for en aktivitet som kom til eller ble borte: slik den sto.
  const linjer = foer.bilde.length && etter.bilde.length ? endringslinjer(foer.bilde, etter.bilde, g) : tekst.detaljer.length ? [tekst.detaljer.join(' · ')] : []
  const gjelder = gjelderdatoer(h.omrade.spenn, g.iDag)
  const merke = verbtekst(verb) === OVERSIKTSART[art] ? null : verbtekst(verb)
  return (
    <li className="kalenderhistorikk__rad" data-hva={art} data-aktivitet={h.rot}>
      <div className="kalenderhistorikk__tilstand">
        <div className="kalenderhistorikk__hva">
          <p className="kalenderhistorikk__tittel">
            {kategori ? <KIkon navn={kategoriikon(kategori)} storrelse="ui" /> : null}
            <strong>{tekst.tittel}</strong>
            <span className="merke">Aktivitet</span>
            <span className="merke">{OVERSIKTSART[art]}</span>
            {merke ? <span className="merke">{merke}</span> : null}
          </p>
          <ul className="kalenderhistorikk__linjer">
            {linjer.slice(0, MAKS_OVERSIKTSLINJER).map((l) => (
              <li key={l}>{l}</li>
            ))}
            {linjer.length > MAKS_OVERSIKTSLINJER ? <li className="kalenderhistorikk__gjelder">og {linjer.length - MAKS_OVERSIKTSLINJER} til</li> : null}
            {gjelder ? <li className="kalenderhistorikk__gjelder">Gjelder {gjelder}</li> : null}
          </ul>
        </div>
        <Knapp variant="subtle" onClick={() => onApne(h.rot, tekst.tittel)} aria-label={`Vis historikk for aktiviteten ${tekst.tittel}`}>
          Vis historikk
        </Knapp>
      </div>
      <p className="kalenderhistorikk__handling">
        Utført {tidsrom(h.forsteKl, h.kl, g.tidssone)}, av {hvem(h.hendelse.etter.rad, g)}
        {ledd.length > 1 ? ` (${ledd.length} endringer slått sammen)` : ''}
      </p>
    </li>
  )
}
