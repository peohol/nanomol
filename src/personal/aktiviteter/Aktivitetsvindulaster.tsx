/**
 * Vinduet for en aktivitet på forsiden, med koden hentet først når den trengs
 * (#1084): panelene der viser bare radene, og redigeringen, historikken og
 * målgruppevalget i `Aktivitetsvindu` er om lag 90 kB som forsiden ellers
 * måtte hente før noe ble vist.
 *
 * Koden forhåndslastes når nettleseren har tid til overs
 * ({@link useAktivitetsvinduKlart}), så vinduet som regel åpner med en gang.
 * Er den ikke kommet, står det samme ventefeltet som mens aktiviteten hentes.
 * Kalenderen og fanene på personalsiden viser vinduet direkte.
 */
import { Suspense } from 'react'
import { Modallag } from '../../components/Modallag'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { useNaarLedig } from '../../hooks/useNaarLedig'
import { senere } from '../../oppdatering/senere'
import type { Vinduprops } from './Aktivitetsvindu'

const Vindu = senere(() => import('./Aktivitetsvindu'), 'Aktivitetsvindu')

/** Henter vinduets kode når nettleseren er ledig, for flaten som kan åpne det. */
export function useAktivitetsvinduKlart(): void {
  useNaarLedig(Vindu.forhandslast)
}

export function Aktivitetsvindulaster(props: Vinduprops) {
  return (
    <Suspense
      fallback={
        <Modallag apen tittel="Aktivitet" ikon="kalender" onLukk={props.onLukk}>
          <Ventefelt tekst="Henter aktiviteten …" />
        </Modallag>
      }
    >
      <Vindu {...props} />
    </Suspense>
  )
}
