import { useState } from 'react'

/**
 * Utpekingen av en rolle eller rettighet med en avkrysning som lagres med en
 * gang (vaktplanansvarlig, ferieansvarlig): hvem det arbeides med, feilen, og
 * kvitteringen som sier hva som ble lagret (#1111), så en endring uten
 * «Lagre»-knapp ikke går ubemerket.
 */
export function useUtpeking(lagre: (hvem: string, ansvarlig: boolean) => Promise<unknown>, etter: () => void, rolle: string, navn: (hvem: string) => string | undefined) {
  const [arbeider, setArbeider] = useState<string | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  const [kvittering, setKvittering] = useState<string | null>(null)

  const sett = async (hvem: string, ansvarlig: boolean) => {
    setArbeider(hvem)
    setFeil(null)
    setKvittering(null)
    try {
      await lagre(hvem, ansvarlig)
      setKvittering(`Lagret: ${navn(hvem) ?? 'Medarbeideren'} er ${ansvarlig ? 'nå' : 'ikke lenger'} ${rolle}.`)
    } catch (e) {
      setFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
    } finally {
      setArbeider(null)
      etter()
    }
  }
  return { arbeider, feil, kvittering, sett }
}
