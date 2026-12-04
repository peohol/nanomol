/**
 * Vinduet for en aktivitet, fra fanen, kalenderen og forsiden (#701): en ny
 * aktivitet, en forekomst den innloggede kan endre (redigeringen), eller en
 * forekomst hen bare ser (detaljene).
 *
 * Valget holder bare identiteten (`<rot>:<opprinnelig>` og datoen den har),
 * så det som tas vare på over en oppdatering av appen, aldri er en gammel
 * kopi: forekomsten slås opp på nytt hver gang, i lesingen for den
 * innloggede (`personal_aktiviteter`) og i administrasjonen
 * (`personal_aktivitetsserier`), så redigeringen alltid bygger på seriens
 * siste revisjon og myndigheten nå. Finnes den ikke lenger for den
 * innloggede (slettet, utenfor målgruppen, medlemskapet avsluttet,
 * aktivitetene slått av), lukkes vinduet.
 */
import { useCallback, useEffect, useMemo } from 'react'
import { aktivitetstid, segmentdatoer, type Aktivitetsadministrasjon, type Aktivitetsforekomst, type Aktivitetsserie } from '@delt/personal/aktiviteter'
import { beskrivGjentakelse } from '@delt/personal/gjentakelse'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Modallag } from '../../components/Modallag'
import { useHenting } from '../../hooks/useHenting'
import type { Personalgrunnlag } from '../grunnlag'
import { KIkon } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { erMedFremover, lesMedarbeidergrunnlag } from '../medarbeidere/modell'
import { AktivitetFinnesIkke, hentAdministrasjon, hentAktiviteter } from './api'
import type { Utfort } from './angring'
import { Aktivitetsredigering } from './Aktivitetsredigering'
import type { Malgruppeperson } from './Malgruppevalg'
import { kategoriikon } from './visning'

/** En ny aktivitet fra en dato, eller forekomsten med identiteten `id` (`<rot>:<opprinnelig>`) som har datoen `dato`. */
export type Aktivitetsvalg = { slag: 'ny'; dato: IsoDate } | { slag: 'forekomst'; id: string; dato: IsoDate }

/** Valget for en forekomst: bare identiteten og datoen. */
export const forekomstvalg = (f: Pick<Aktivitetsforekomst, 'id' | 'dato'>): Aktivitetsvalg => ({ slag: 'forekomst', id: f.id, dato: f.dato })

/** Roten og den opprinnelige datoen i en forekomst-ID. */
export function delerAv(id: string): { rot: string; opprinnelig: IsoDate } {
  const i = id.lastIndexOf(':')
  return { rot: id.slice(0, i), opprinnelig: id.slice(i + 1) }
}

/** Raden i roten forekomsten hører til: den som står for seg selv, eller segmentet med den opprinnelige datoen. */
export function raden(serier: readonly Aktivitetsserie[], rot: string, opprinnelig: IsoDate): Aktivitetsserie | undefined {
  return (
    serier.find((s) => s.rot === rot && s.opprinnelig === opprinnelig) ??
    serier.find((s) => s.rot === rot && !s.opprinnelig && (s.unntak.some((u) => u.dato === opprinnelig) || segmentdatoer(s, opprinnelig, opprinnelig).length > 0))
  )
}

/** Stillingene og personene målgruppen kan velges blant: medarbeiderne som er med fremover. */
export function malgruppegrunnlag(grunnlag: Personalgrunnlag) {
  const g = lesMedarbeidergrunnlag(grunnlag)
  const personer: Malgruppeperson[] = g.medarbeidere.filter((m) => erMedFremover(m, g.iDag)).map((m) => ({ id: m.id, navn: m.navn }))
  return { iDag: g.iDag, stillinger: g.stillinger, personer }
}

interface Vinduprops {
  fagmiljo: string
  grunnlag: Personalgrunnlag
  valg: Aktivitetsvalg
  onEndret: () => void
  onUtfort?: Utfort
  onLukk: () => void
}

/** Det vinduet bygger på: forekomsten slik den innloggede ser den (om noen), og administrasjonen for datoene. */
interface Oppslag {
  forekomst: Aktivitetsforekomst | null
  adm: Aktivitetsadministrasjon
}

const FINNES_IKKE = Symbol('finnes ikke')

export function Aktivitetsvindu({ fagmiljo, grunnlag, valg, onEndret, onUtfort, onLukk }: Vinduprops) {
  const id = valg.slag === 'forekomst' ? valg.id : null
  const { rot, opprinnelig } = id ? delerAv(id) : { rot: null, opprinnelig: valg.dato }
  const fra = opprinnelig < valg.dato ? opprinnelig : valg.dato
  const til = opprinnelig > valg.dato ? opprinnelig : valg.dato
  const hent = useCallback(
    (): Promise<Oppslag | typeof FINNES_IKKE> =>
      Promise.all([id ? hentAktiviteter(fagmiljo, valg.dato, valg.dato) : Promise.resolve([]), hentAdministrasjon(fagmiljo, fra, til)]).then(
        ([liste, adm]) => ({ forekomst: liste.find((f) => f.id === id) ?? null, adm }),
        (feil: unknown) => (feil instanceof AktivitetFinnesIkke ? FINNES_IKKE : Promise.reject(feil)),
      ),
    [fagmiljo, id, valg.dato, fra, til],
  )
  const { tilstand, hentPaNytt } = useHenting(hent, fagmiljo)
  const mal = useMemo(() => malgruppegrunnlag(grunnlag), [grunnlag])
  const endret = useCallback(() => {
    onEndret()
    void hentPaNytt()
  }, [onEndret, hentPaNytt])
  const oppslag = tilstand.status === 'klar' ? tilstand.data : null
  const serie = oppslag && oppslag !== FINNES_IKKE && rot ? raden(oppslag.adm.serier, rot, opprinnelig) : undefined
  const borte = oppslag === FINNES_IKKE || (oppslag !== null && rot !== null && !serie && !oppslag.forekomst)
  useEffect(() => {
    if (borte) onLukk()
  }, [borte, onLukk])

  if (tilstand.status !== 'klar') {
    return (
      <Modallag apen tittel="Aktivitet" ikon="kalender" onLukk={onLukk}>
        {tilstand.status === 'feil' ? (
          <p className="skjemafeil" role="alert">
            {tilstand.melding}
          </p>
        ) : (
          <p role="status">Henter aktiviteten …</p>
        )}
      </Modallag>
    )
  }
  if (borte || !oppslag) return null
  if (rot && !serie) return <Aktivitetsdetalj forekomst={oppslag.forekomst!} onLukk={onLukk} />
  const adm = oppslag.adm
  return (
    <Aktivitetsredigering
      key={serie ? `${serie.id}:${serie.revisjon}` : 'ny'}
      fagmiljo={fagmiljo}
      maal={serie ? { slag: 'forekomst', serie, opprinnelig } : { slag: 'ny', dato: valg.dato < adm.i_dag ? adm.i_dag : valg.dato }}
      iDag={adm.i_dag}
      kategorier={adm.kategorier}
      stillinger={mal.stillinger}
      personer={mal.personer}
      onEndret={endret}
      onUtfort={onUtfort}
      onLukk={onLukk}
    />
  )
}

/** En forekomst den innloggede ser, men ikke kan endre. */
export function Aktivitetsdetalj({ forekomst: f, onLukk }: { forekomst: Aktivitetsforekomst; onLukk: () => void }) {
  return (
    <Modallag
      apen
      tittel={f.tittel}
      ikon="kalender"
      meta={f.kategori.navn}
      onLukk={onLukk}
      fot={
        <Button variant="subtle" onClick={onLukk}>
          Lukk
        </Button>
      }
    >
      <dl className="aktivitet__detalj">
        <dt>
          <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" />
          <span className="kun-skjermleser">Når</span>
        </dt>
        <dd>
          {f.dato === f.sluttdato ? dato.langAar(f.dato) : `${dato.langAar(f.dato)} – ${dato.langAar(f.sluttdato)}`}, {aktivitetstid(f).toLowerCase()}
        </dd>
        {f.gjentas && (
          <>
            <dt className="kun-skjermleser">Gjentas</dt>
            <dd>{f.endret ? 'Del av en serie, endret for denne datoen' : 'Del av en serie'}</dd>
          </>
        )}
        <dt className="kun-skjermleser">Gjelder</dt>
        <dd>{f.omfang.navn}</dd>
      </dl>
      {f.beskrivelse && <p className="aktivitet__beskrivelse">{f.beskrivelse}</p>}
    </Modallag>
  )
}

/** «Hver uke på tirsdag» for en serie, eller ingenting for en enkelt aktivitet. */
export const serietekst = (start: IsoDate, regel: Parameters<typeof beskrivGjentakelse>[1] | null): string | null => (regel ? beskrivGjentakelse(start, regel) : null)
