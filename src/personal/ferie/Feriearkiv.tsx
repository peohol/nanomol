/**
 * Underfanen «Arkiv» i fanen Ferie (#1046, docs/personal.md §6.6): vedtakene
 * (godkjent og avvist, også de omgjorte) og de avklarte endringene som
 * gjelder datoer i et tidsrom, med filtre på medarbeider og beslutning.
 *
 * Et vedtak som står, kan omgjøres i «…»-menyen: til det motsatte vedtaket
 * eller tilbake til «Ikke vurdert». Dialogen sier hvilke dager det gjelder,
 * og hvilke som er endret i kalenderen siden og ikke røres. Medarbeideren får
 * en ny beskjed ved et nytt vedtak, og beskjeden om det gamle går bort.
 *
 * Arkivet følger oppbevaringen: vedtakene slettes 12 måneder etter den siste
 * datoen de gjelder (docs/personal-oppbevaring.md).
 */
import { useCallback, useMemo, useState } from 'react'
import { addDays } from '@delt/personal/dates'
import { datospenn } from '@delt/personal/forlop'
import { datoliste } from '@delt/personal/perioder'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Nedtrekksmeny, Menyvalg } from '../../components/toppmeny/Nedtrekksmeny'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { personaladresse } from '../../domain/rute'
import { useBevart, type Bevaringsform } from '../../oppdatering/Bevaring'
import { Datofelt } from '../Datofelt'
import { objekt } from '../kalender/data'
import { Avatar, KIkon } from '../kalender/deler'
import { opphavstid } from '../kalender/statusopphav'
import { hentFeriearkiv, omgjorFerievedtak, type Ferievedtak, type Omgjoring } from './api'
import { Sakinnhold, type Ferievisning } from './Ferieendringer'
import { Feriehandling } from './Feriehandling'
import { useFerieoppslag } from './hent'
import { ARKIVUTVALG, arkivposter, omgjoringerFor, omtale, stor, type Arkivutvalg } from './modell'

/** Arkivet viser et halvt år bakover og et år fremover når ingen annet er valgt (høyst 800 dager). */
const STANDARD_BAKOVER = 183
const STANDARD_FREMOVER = 365
const STORST = 800

interface Arkivfilter {
  fra: IsoDate | ''
  til: IsoDate | ''
  utvalg: Arkivutvalg
  medarbeider: string
}
const UTEN: Arkivfilter = { fra: '', til: '', utvalg: 'alle', medarbeider: '' }
const erDato = (v: unknown): v is IsoDate | '' => v === '' || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
const FILTERFORM: Bevaringsform<Arkivfilter> = {
  lagre: (v) => v,
  les: (v) => {
    const o = objekt(v)
    return erDato(o.fra) && erDato(o.til) && ARKIVUTVALG.some((u) => u.verdi === o.utvalg) && typeof o.medarbeider === 'string'
      ? { fra: o.fra, til: o.til, utvalg: o.utvalg as Arkivutvalg, medarbeider: o.medarbeider }
      : undefined
  },
}

const OMGJORING: Record<Omgjoring, { meny: string; tittel: string; knapp: string }> = {
  godkjent: { meny: 'Godkjenn i stedet', tittel: 'Godkjenne i stedet?', knapp: 'Godkjenn og varsle' },
  avvist: { meny: 'Avvis i stedet', tittel: 'Avvise i stedet?', knapp: 'Avvis og varsle' },
  ikke_vurdert: { meny: 'Tilbake til «Ikke vurdert»', tittel: 'Tilbake til «Ikke vurdert»?', knapp: 'Tilbakestill' },
}

/** Hva en omgjøring gjør med kalenderen, i én setning. */
function virkning(v: Ferievedtak, til: Omgjoring, hvem: string, dager: string, artnavn: Ferievisning['artnavn']): string {
  const hva = omtale(v.art, artnavn)
  if (v.beslutning === 'godkjent')
    return til === 'avvist'
      ? `${stor(hva)} ${dager} fjernes fra kalenderen til ${hvem}, som får beskjed om at ønsket er avvist.`
      : v.art === 'onske'
        ? `${dager} blir et ferieønske igjen hos ${hvem}, uten godkjenning, og står i Ferieønsker som ikke vurdert.`
        : `${stor(hva)} ${dager} står i kalenderen til ${hvem}, men uten godkjenning, og står i Ferieønsker som ikke vurdert.`
  return til === 'godkjent'
    ? `${hvem} får ${hva} ${dager} i kalenderen, godkjent av leder, og får beskjed om det.`
    : `${dager} blir ${v.art === 'onske' ? 'et ferieønske' : `${artnavn(v.art)} uten ledergodkjenning`} igjen hos ${hvem}, og står i Ferieønsker som ikke vurdert.`
}

export function Feriearkiv(v: Ferievisning) {
  const { fagmiljo, navn, iDag, bro, tidssone } = v
  const [filter, settFilter] = useBevart<Arkivfilter>(`ferie/${fagmiljo}/arkiv`, UTEN, FILTERFORM)
  const fra = filter.fra || addDays(iDag, -STANDARD_BAKOVER)
  const tilValgt = filter.til || addDays(iDag, STANDARD_FREMOVER)
  // Tidsrommet databasen gir, høyst 800 dager fra «fra».
  const til = tilValgt < fra ? fra : tilValgt > addDays(fra, STORST) ? addDays(fra, STORST) : tilValgt
  const { tilstand, hentPaNytt } = useFerieoppslag(
    fagmiljo,
    `${fagmiljo}|${fra}|${til}`,
    useCallback(() => hentFeriearkiv(fagmiljo, fra, til), [fagmiljo, fra, til]),
    v.onBortfalt,
  )
  // Vedtaket som omgjøres, etter ID-en: dialogen viser alltid det som er hentet sist.
  const [omgjoring, settOmgjor] = useState<{ vedtak: string; til: Omgjoring } | null>(null)
  const [kvittering, settKvittering] = useState<string | null>(null)

  const data = tilstand.status === 'klar' ? tilstand.data : null
  const poster = useMemo(() => (data ? arkivposter(data.vedtak, data.saker, filter.utvalg, filter.medarbeider) : []), [data, filter.utvalg, filter.medarbeider])
  const omgjort = omgjoring && data?.vedtak.find((x) => x.id === omgjoring.vedtak)
  const omgjor = omgjort && omgjoringerFor(omgjort).includes(omgjoring.til) ? { vedtak: omgjort, til: omgjoring.til } : null
  const medarbeidere = useMemo(
    () => (data ? [...new Set([...data.vedtak.map((x) => x.medarbeider), ...data.saker.map((s) => s.medarbeider)])].sort((a, b) => navn(a).localeCompare(navn(b), 'nb')) : []),
    [data, navn],
  )

  return (
    <>
      <div className="ferie__filterfelt ferie__filterfelt--arkiv">
        <label className="felt">
          <span className="felt__etikett">Fra</span>
          <Datofelt value={fra} onChange={(e) => settFilter((f) => ({ ...f, fra: e.target.value }))} />
        </label>
        <label className="felt">
          <span className="felt__etikett">Til</span>
          <Datofelt value={til} min={fra} onChange={(e) => settFilter((f) => ({ ...f, til: e.target.value }))} />
        </label>
        <label className="felt">
          <span className="felt__etikett">Vis</span>
          <select className="felt__inndata" value={filter.utvalg} onChange={(e) => settFilter((f) => ({ ...f, utvalg: e.target.value as Arkivutvalg }))}>
            {ARKIVUTVALG.map((u) => (
              <option key={u.verdi} value={u.verdi}>
                {u.merke}
              </option>
            ))}
          </select>
        </label>
        <label className="felt">
          <span className="felt__etikett">Medarbeider</span>
          <select className="felt__inndata" value={filter.medarbeider} onChange={(e) => settFilter((f) => ({ ...f, medarbeider: e.target.value }))}>
            <option value="">Alle</option>
            {medarbeidere.map((m) => (
              <option key={m} value={m}>
                {navn(m)}
              </option>
            ))}
          </select>
        </label>
        {(filter.fra || filter.til || filter.utvalg !== 'alle' || filter.medarbeider) && (
          <Button variant="subtle" onClick={() => settFilter(UTEN)}>
            Nullstill filtrene
          </Button>
        )}
      </div>
      {tilstand.status === 'laster' && <Ventefelt tekst="Henter arkivet …" />}
      {tilstand.status === 'feil' && (
        <div className="gruppeside__del">
          <p className="skjemafeil" role="alert">
            {tilstand.melding}
          </p>
          <div>
            <Button variant="kant" onClick={() => void hentPaNytt()}>
              Prøv igjen
            </Button>
          </div>
        </div>
      )}
      {kvittering && (
        <p className="ferie__melding ferie__melding--ok" role="status">
          <KIkon navn="yes" storrelse="ui" /> {kvittering}{' '}
          <Button variant="subtle" onClick={() => settKvittering(null)}>
            OK
          </Button>
        </p>
      )}
      {data && (
        <>
          <p className="ferie__antall" aria-live="polite">
            {poster.length === 0 ? 'Ingenting i arkivet passer tidsrommet og filtrene.' : `${poster.length} i arkivet for ${datospenn(fra, til, iDag)}.`}
          </p>
          <ul className="ferie__liste" aria-label="Arkivet">
            {poster.map((p) =>
              p.slag === 'sak' ? (
                <li key={`sak:${p.sak.id}`} className="ferie__onske ferie__arkivpost" data-slag="sak">
                  <div className="ferie__hode">
                    <Avatar navn={navn(p.sak.medarbeider)} id={p.sak.medarbeider} liten />
                    <Sakinnhold sak={p.sak} navn={navn} iDag={iDag} bro={bro} tidssone={tidssone} artnavn={v.artnavn} />
                  </div>
                  <span className="ferie__vurdert">
                    Endring i godkjent ferie, avklart{p.sak.avklartSom ? ` av ${navn(p.sak.avklartSom)}` : ''} {p.sak.avklartKl ? opphavstid(p.sak.avklartKl, tidssone) : ''}
                  </span>
                </li>
              ) : (
                <Vedtaksrad key={`vedtak:${p.vedtak.id}`} vedtak={p.vedtak} {...v} onOmgjor={(til) => settOmgjor({ vedtak: p.vedtak.id, til })} />
              ),
            )}
          </ul>
        </>
      )}
      {omgjor && (
        <Feriehandling
          apen
          tittel={OMGJORING[omgjor.til].tittel}
          ikon={omgjor.til === 'ikke_vurdert' ? 'reset' : 'send'}
          knapp={OMGJORING[omgjor.til].knapp}
          onUtfor={() => omgjorFerievedtak(fagmiljo, omgjor.vedtak.id, omgjor.til, omgjor.vedtak.omgjorbare)}
          onLukk={() => settOmgjor(null)}
          onUtfort={() => {
            settKvittering(`Vedtaket for ${navn(omgjor.vedtak.medarbeider)} er omgjort.`)
            settOmgjor(null)
            void hentPaNytt()
          }}
          onEndret={() => void hentPaNytt()}
          onBortfalt={v.onBortfalt}
        >
          <p>{virkning(omgjor.vedtak, omgjor.til, navn(omgjor.vedtak.medarbeider), datoliste(omgjor.vedtak.omgjorbare, iDag, bro), v.artnavn)}</p>
          {omgjor.vedtak.omgjorbare.length < omgjor.vedtak.datoer.length && (
            <p className="felt__hjelp">
              {datoliste(
                omgjor.vedtak.datoer.filter((d) => !omgjor.vedtak.omgjorbare.includes(d)),
                iDag,
                bro,
              )}{' '}
              er endret i kalenderen siden vedtaket eller passert, og røres ikke.
            </p>
          )}
        </Feriehandling>
      )}
    </>
  )
}

function Vedtaksrad({ vedtak: x, navn, iDag, bro, tidssone, artnavn, onOmgjor }: Ferievisning & { vedtak: Ferievedtak; onOmgjor: (til: Omgjoring) => void }) {
  const hvem = navn(x.medarbeider)
  const dager = datoliste(x.datoer, iDag, bro)
  const valg = omgjoringerFor(x)
  const godkjent = x.beslutning === 'godkjent'
  return (
    <li className="ferie__onske ferie__arkivpost" data-slag="vedtak" data-vurdering={godkjent ? 'godkjenn' : 'avvis'} data-omgjort={x.opphevetKl ? '' : undefined}>
      <div className="ferie__hode">
        <Avatar navn={hvem} id={x.medarbeider} liten />
        <KIkon navn={godkjent ? 'yes' : 'no'} storrelse="ui" etikett={godkjent ? 'Godkjent' : 'Avvist'} />
        <span className="ferie__tekst">
          <span className="ferie__navn">{hvem}</span>
          <span className="ferie__datoer">{dager}</span>
          <span className="ferie__meta">
            {godkjent ? 'Godkjent' : 'Avvist'}
            {x.art !== 'onske' && ` · ${artnavn(x.art)} lagt inn selv`}
            {x.erstatter && ' · omgjøring'}
          </span>
          <span className="ferie__meta ferie__meta--hel">
            {x.vedtattSom ? `av ${navn(x.vedtattSom)} ` : ''}
            {opphavstid(x.vedtattKl, tidssone)}
          </span>
          {x.opphevetKl && (
            <span className="ferie__meta ferie__meta--hel">
              Omgjort{x.opphevetSom ? ` av ${navn(x.opphevetSom)}` : ''} {opphavstid(x.opphevetKl, tidssone)}
              {!x.erstattetAv && ', tilbake til «Ikke vurdert»'}
            </span>
          )}
          {x.avslagSlettet && <span className="ferie__meta ferie__meta--hel">Medarbeideren har fjernet markeringen i kalenderen.</span>}
        </span>
        <a className="ferie__lenke" href={personaladresse('kalender', x.fra)} data-hint="Åpne dagen i kalenderen">
          <KIkon navn="kalender" storrelse="ui" />
          <span className="kun-skjermleser">
            Åpne {dager} for {hvem} i kalenderen
          </span>
        </a>
        {valg.length > 0 && (
          <Nedtrekksmeny knapp={{ ikon: 'more', etikett: `Omgjør vedtaket for ${hvem}, ${dager}`, variant: 'stille', storrelse: 'liten' }} etikett="Omgjør vedtaket" lag="feriearkiv" lat>
            {(lukk) =>
              valg.map((til) => (
                <Menyvalg
                  key={til}
                  ikon={til === 'godkjent' ? 'yes' : til === 'avvist' ? 'no' : 'reset'}
                  tekst={OMGJORING[til].meny}
                  onClick={() => {
                    lukk()
                    onOmgjor(til)
                  }}
                />
              ))
            }
          </Nedtrekksmeny>
        )}
      </div>
    </li>
  )
}
