/**
 * Fanen Vaktfordeling (personal-design.md §5, B19), for dem som redigerer
 * kalenderen: hvor langt planen er publisert, kladden med det den endrer,
 * konfliktene og de udekkede plassene, og «Publiser forslag», «Avbryt» og
 * «Trekk tilbake siste publisering». Kladden justeres i kalenderen, der den
 * har stiplet ramme. Det automatiske forslaget og vaktbelastningen kommer i
 * samme fane (P4c).
 *
 * Alt her er et grensesnitt: databasen kontrollerer rollen, revisjonene,
 * konfliktene og de udekkede plassene på nytt ved hvert kall.
 */
import { useEffect, useMemo, useState } from 'react'
import { beskrivKonflikt, FORELDET, type Publiseringscelle, type Udekket } from '@delt/personal/kladd'
import { personById, statusIndex } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { Merke } from '../../components/Merke'
import { Modallag } from '../../components/Modallag'
import { Panelhode } from '../../components/Panelhode'
import type { Faneinnhold } from '../faner'
import { KIkon, Knapp, StatusIkon } from './deler'
import { useKalender } from './Kalenderdata'
import { Kalenderramme } from './Kalenderramme'
import { udekketIPlanen, useKladd, type Kladdlag } from './Kladdlag'
import { dato, kortnavn, toneKlasse } from './visning'
import './vaktfordeling.css'

export function Vaktfordelingside(innhold: Faneinnhold) {
  return (
    <Kalenderramme {...innhold}>
      <Vaktfordeling />
    </Kalenderramme>
  )
}

const flertall = (n: number, en: string, flere: string) => `${n} ${n === 1 ? en : flere}`

export function Vaktfordeling() {
  const { today, vis, hentet } = useKalender()
  const k = useKladd()
  // Den operative planen hentes for hele kladden og publiseringen, så planen og de udekkede plassene regnes riktig.
  const til = [k.kladd?.til, k.operativ.publishedThrough, k.sistePublisering?.til].reduce<IsoDate>((a, d) => (d && d > a ? d : a), today)
  const fra = k.kladd && k.kladd.fra < today ? k.kladd.fra : today
  useEffect(() => vis(fra, til), [vis, fra, til])
  const klar = k.hentet && hentet(fra, til)
  return (
    <div className="gruppeside__del vaktfordeling" aria-busy={!klar}>
      <Publiseringsstatus k={k} />
      {k.hentefeil ? (
        <div className="vaktfordeling__feil" role="alert">
          <p className="skjemafeil">Kladden kunne ikke hentes: {k.hentefeil}</p>
          <Knapp onClick={k.provIgjen}>Prøv igjen</Knapp>
        </div>
      ) : null}
      {!klar ? (
        <p className="gruppeside__ingress" role="status">
          Henter kladden …
        </p>
      ) : k.kladd && k.plan ? (
        <Kladdpanel k={k} />
      ) : (
        <p className="gruppeside__ingress">
          Det er ingen kladd nå. Vakter du legger inn i kalenderen etter publisert plan, havner i kladden. Kollegene ser dem først når kladden er publisert.
        </p>
      )}
    </div>
  )
}

/** Hvor langt planen er publisert, og tilbaketrekking av siste publisering de første 24 timene. */
function Publiseringsstatus({ k }: { k: Kladdlag }) {
  const [bekreft, settBekreft] = useState(false)
  const p = k.sistePublisering
  const frist = p ? new Date(p.frist).toLocaleString('nb-NO', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : null
  return (
    <section className="vaktfordeling__publisering" aria-label="Publisering">
      <KIkon navn="publish" />
      <p>
        {k.operativ.publishedThrough ? (
          <span>
            Publisert til og med <strong>{dato.dagMndLang(k.operativ.publishedThrough)}</strong>
          </span>
        ) : (
          <span>Ingen vakter er publisert ennå.</span>
        )}
        {frist ? <small>Siste publisering kan trekkes tilbake til {frist}.</small> : null}
      </p>
      {p ? (
        <Knapp ikon="angre" disabled={k.arbeider} onClick={() => settBekreft(true)}>
          Trekk tilbake siste publisering
        </Knapp>
      ) : null}
      <Modallag
        apen={bekreft}
        tittel="Trekk tilbake siste publisering?"
        ikon="publish"
        onLukk={() => settBekreft(false)}
        fot={
          <div className="vaktfordeling__knapper">
            <Knapp variant="subtle" onClick={() => settBekreft(false)}>
              Avbryt
            </Knapp>
            <Knapp variant="primary" data-autofocus="" disabled={k.arbeider} onClick={() => (settBekreft(false), void k.trekkTilbake())}>
              Trekk tilbake
            </Knapp>
          </div>
        }
      >
        <p>
          Den forrige planen gjenopprettes fra i dag for vaktene publiseringen endret, og forslaget blir kladd igjen. Er noen av vaktene endret siden, trekkes
          ingenting tilbake.
        </p>
      </Modallag>
    </section>
  )
}

/** Kladden: hva den endrer, konflikter, ugyldige kandidater og udekkede plasser, med Publiser forslag og Avbryt. */
function Kladdpanel({ k }: { k: Kladdlag }) {
  const plan = k.plan!
  const kladd = k.kladd!
  // Antallet som bekreftes: det planen her viser, eller det databasen fant da den avviste publiseringen.
  const [bekreft, settBekreft] = useState<number | null>(null)
  const udekket = udekketIPlanen(plan)
  const publiserbar = !plan.konflikter.length && !plan.ugyldige.length && !plan.foreldet && !k.arbeider
  const konflikter = useMemo(() => k.konflikter.map((c) => beskrivKonflikt(k.operativ, c)), [k.konflikter, k.operativ])
  const publiser = async (n: number) => {
    settBekreft(null)
    const r = await k.publiser(n)
    if (!r.ok && r.udekket !== undefined) settBekreft(r.udekket)
  }
  return (
    <section className="vaktfordeling__kladd" aria-labelledby="kladd-tittel">
      <div className="vaktfordeling__hode">
        <div>
          <Panelhode id="kladd-tittel" ikon="kalender">
            Kladd
          </Panelhode>
          <Merke tone="aksent">Ikke publisert</Merke>
          <p className="vaktfordeling__sammendrag">
            {dato.dagMnd(kladd.fra)}–{dato.dagMnd(kladd.til)} {kladd.til.slice(0, 4)}. {flertall(plan.celler.length, 'endring', 'endringer')}. Vakter i
            tidsrommet: {plan.antall.for} publisert, {plan.antall.etter} med kladden.
            {udekket ? ` ${flertall(udekket, 'plass', 'plasser')} udekket.` : ''}
          </p>
        </div>
        <div className="vaktfordeling__knapper">
          <Knapp variant="subtle" disabled={k.arbeider} onClick={() => void k.avbryt()}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" ikon="publish" disabled={!publiserbar} onClick={() => (udekket ? settBekreft(udekket) : void publiser(0))}>
            Publiser forslag
          </Knapp>
        </div>
      </div>
      <p className="vaktfordeling__dempet">Kladden har stiplet ramme i kalenderen og justeres der. Kollegene ser den ikke før den er publisert.</p>
      {plan.foreldet ? (
        <p className="vaktfordeling__advarsel" role="status">
          <KIkon navn="advarsel" /> {FORELDET}
        </p>
      ) : null}
      {plan.utlopte.length ? (
        <p className="vaktfordeling__dempet">{flertall(plan.utlopte.length, 'endring', 'endringer')} i kladden gjelder passerte dager og publiseres ikke.</p>
      ) : null}
      {konflikter.length ? (
        <div className="vaktfordeling__konflikter" role="alert">
          <p>
            <KIkon navn="advarsel" />{' '}
            {konflikter.length === 1
              ? 'En vakt i kladden er i konflikt med en endring i kalenderen.'
              : `${konflikter.length} vakter i kladden er i konflikt med endringer i kalenderen.`}{' '}
            Konfliktene må løses eller fjernes før publisering.
          </p>
          <ul>
            {konflikter.map((c) => (
              <li key={`${c.celle.personId}|${c.celle.date}`}>
                {c.person}, {dato.kort(c.celle.date)}: {c.vakt?.name ?? 'vakt'} i kladden{c.naa ? `, nå ${c.naa.name}` : ''}
              </li>
            ))}
          </ul>
          <Knapp variant="subtle" disabled={k.arbeider} onClick={() => void k.fjernKonflikter()}>
            Fjern konfliktene fra kladden
          </Knapp>
        </div>
      ) : null}
      {plan.ugyldige.length ? (
        <ul className="vaktfordeling__ugyldige" role="alert">
          {plan.ugyldige.map((u) => (
            <li key={u}>{u}</li>
          ))}
        </ul>
      ) : null}
      <Endringer celler={plan.celler} udekket={plan.udekket} />
      <Modallag
        apen={bekreft !== null}
        tittel="Publisere med udekkede plasser?"
        ikon="publish"
        onLukk={() => settBekreft(null)}
        fot={
          <div className="vaktfordeling__knapper">
            <Knapp variant="subtle" onClick={() => settBekreft(null)}>
              Avbryt
            </Knapp>
            <Knapp variant="primary" data-autofocus="" disabled={k.arbeider} onClick={() => void publiser(bekreft ?? 0)}>
              Publiser med {flertall(bekreft ?? 0, 'udekket plass', 'udekkede plasser')}
            </Knapp>
          </div>
        }
      >
        <p>
          {flertall(bekreft ?? 0, 'plass står', 'plasser står')} udekket{' '}
          {plan.fra === plan.til ? dato.dagMnd(plan.fra) : `fra ${dato.dagMnd(plan.fra)} til ${dato.dagMnd(plan.til)}`}. {bekreft === 1 ? 'Den' : 'De'} vises
          som udekket for alle etter publiseringen.
        </p>
        {bekreft === udekket ? (
          <ul className="vaktfordeling__liste">
            {plan.udekket.slice(0, 12).map((u) => (
              <li key={`${u.date}|${u.status.id}`}>
                <StatusIkon def={u.status} /> {u.status.name}, {dato.kort(u.date)}
                {u.antall > 1 ? ` (${u.antall})` : ''}
              </li>
            ))}
            {plan.udekket.length > 12 ? <li>… og {plan.udekket.length - 12} til</li> : null}
          </ul>
        ) : (
          <p>Kalenderen er endret siden kladden ble vist, så antallet er et annet nå.</p>
        )}
      </Modallag>
    </section>
  )
}

/** Kladdens endringer per dag og vakttype: det som erstattes (gjennomstreket) og det nye. */
function Endringer({ celler, udekket }: { celler: Publiseringscelle[]; udekket: Udekket[] }) {
  const { state } = useKalender()
  const statuses = statusIndex(state.rules)
  const navn = useMemo(() => kortnavn(state.people), [state.people])
  const hvem = (e: CalendarEntry | null) => (e ? (navn.get(e.personId) ?? personById(state, e.personId)?.name ?? '') : '')
  const type = (c: Publiseringscelle) => (c.etter ?? c.for)?.statusId
  const typer = useMemo(
    () => [...new Set([...celler.map(type), ...udekket.map((u) => u.status.id)].filter((x): x is string => !!x))].flatMap((id) => statuses.get(id) ?? []),
    [celler, udekket, statuses],
  )
  const datoer = useMemo(() => [...new Set([...celler.map((c) => c.date), ...udekket.map((u) => u.date)])].sort(), [celler, udekket])
  if (!datoer.length) return <p className="vaktfordeling__dempet">Kladden endrer ingenting.</p>
  return (
    <div className="personaltabell__ramme">
      <table className="personaltabell vaktfordeling__endringer">
        <thead>
          <tr>
            <th scope="col">Dag</th>
            {typer.map((t) => (
              <th key={t.id} scope="col" className={toneKlasse(t)}>
                <span className="vaktfordeling__type">
                  <StatusIkon def={t} /> {t.name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {datoer.map((d) => (
            <tr key={d}>
              <th scope="row">{dato.kort(d)}</th>
              {typer.map((t) => {
                const her = celler.filter((c) => c.date === d && type(c) === t.id)
                const u = udekket.find((x) => x.date === d && x.status.id === t.id)
                return (
                  <td key={t.id}>
                    {her.map((c) => (c.for ? <s key={`f${c.personId}`}>{hvem(c.for)} </s> : null))}
                    {her.map((c) => (c.etter ? <strong key={`e${c.personId}`}>{hvem(c.etter)} </strong> : null))}
                    {her.length && her.every((c) => !c.etter) ? <small>Fjernes</small> : null}
                    {u ? <small className="vaktfordeling__udekket">Udekket{u.antall > 1 ? ` (${u.antall})` : ''}</small> : null}
                    {!her.length && !u ? <span aria-label="Uendret">·</span> : null}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
