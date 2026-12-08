/**
 * Bindingen mellom enheten og kontoen som er logget inn der (#805,
 * docs/chatvarsler.md, «Hva varselet viser»).
 *
 * Tjenestearbeideren (`public/chatvarsler.js`) viser hva et varsel gjelder
 * bare når mottakeren i varselet er kontoen som står her. Appen fører den inn
 * når en konto er logget inn i nettleseren, med utløpet til en økt uten «Hold
 * meg innlogget», og fjerner den før noe annet ved utlogging, når ingen er
 * logget inn, og når en annen konto logger inn (da står den nye). Står den
 * ikke, eller er den gått ut, viser enheten den nøytrale teksten: mangler noe,
 * er følgen alltid mindre innhold, aldri mer.
 *
 * Lageret er IndexedDB, som tjenestearbeideren også kan lese. Navnene er de
 * samme der; en test holder dem like.
 */

export const BINDINGSBASE = 'nanomol-varsler'
export const BINDINGSLAGER = 'binding'
export const BINDINGSNOKKEL = 'enhet'

/** Kontoen enheten er bundet til, og når bindingen går ut (millisekunder siden 1970), eller `null` for en husket økt. */
export interface Enhetsbinding {
  konto: string
  utloper: number | null
}

/** Hvor lenge et kall mot lageret får før det gis opp. */
const FRIST_MS = 2000

/**
 * Kjører `arbeid` på lageret i én transaksjon; `false` når nettleseren ikke
 * har det, ikke svarer innen `frist` eller avviser. Med `bareITide` gjøres
 * ingenting etter fristen: en skriving som er gitt opp, kommer aldri sent
 * (den kunne ellers binde en konto etter at en annen har logget inn eller ut).
 * En sletting får fullføre også etter fristen, siden den bare kan gi mindre
 * innhold.
 */
function iLageret(
  idb: IDBFactory | null | undefined,
  arbeid: (lager: IDBObjectStore) => void,
  { frist = FRIST_MS, bareITide }: { frist?: number; bareITide: boolean },
): Promise<boolean> {
  if (!idb) return Promise.resolve(false)
  return new Promise((ferdig) => {
    let utlopt = false
    const tidtaker = setTimeout(() => {
      utlopt = true
      ferdig(false)
    }, frist)
    const svar = (ok: boolean) => {
      clearTimeout(tidtaker)
      ferdig(ok && !utlopt)
    }
    try {
      const apning = idb.open(BINDINGSBASE, 1)
      apning.onupgradeneeded = () => apning.result.createObjectStore(BINDINGSLAGER)
      apning.onerror = () => svar(false)
      apning.onsuccess = () => {
        const db = apning.result
        if (utlopt && bareITide) {
          db.close()
          return
        }
        try {
          const tx = db.transaction(BINDINGSLAGER, 'readwrite')
          tx.oncomplete = () => svar(true)
          tx.onerror = () => svar(false)
          tx.onabort = () => svar(false)
          arbeid(tx.objectStore(BINDINGSLAGER))
        } catch {
          svar(false)
        } finally {
          db.close()
        }
      }
    } catch {
      svar(false)
    }
  })
}

const standardlager = (): IDBFactory | null => {
  try {
    return typeof indexedDB === 'undefined' ? null : indexedDB
  } catch {
    return null
  }
}

/**
 * Binder enheten til `konto`. Gir `false` når det ikke ble lagret innen
 * `frist`; da skrives ingenting senere, og enheten viser den nøytrale teksten.
 */
export function bindEnheten(binding: Enhetsbinding, idb: IDBFactory | null = standardlager(), frist = FRIST_MS): Promise<boolean> {
  return iLageret(idb, (lager) => lager.put({ konto: binding.konto, utloper: binding.utloper }, BINDINGSNOKKEL), { frist, bareITide: true })
}

/** Fjerner bindingen, så enheten bare viser den nøytrale teksten. Fullføres også etter fristen. */
export function losEnheten(idb: IDBFactory | null = standardlager()): Promise<boolean> {
  return iLageret(idb, (lager) => lager.delete(BINDINGSNOKKEL), { bareITide: false })
}

/** Bindingen slik den står (for testene og kontrollen i appen), eller `null`. */
export function lesBinding(idb: IDBFactory | null = standardlager()): Promise<Enhetsbinding | null> {
  let funnet: Enhetsbinding | null = null
  return iLageret(idb, (lager) => {
    const les = lager.get(BINDINGSNOKKEL)
    les.onsuccess = () => {
      const b = les.result as Partial<Enhetsbinding> | undefined
      funnet = b && typeof b.konto === 'string' ? { konto: b.konto, utloper: typeof b.utloper === 'number' ? b.utloper : null } : null
    }
  }, { bareITide: true }).then(() => funnet)
}

/**
 * Bindingen for økten som gjelder: `konto` er den som er logget inn, og
 * `tilGrensen` millisekundene til en økt uten «Hold meg innlogget» når
 * grensen (`tidTilGrensen`), eller `null` for en husket økt.
 */
export function bindingFor(konto: string, tilGrensen: number | null, naa = Date.now()): Enhetsbinding {
  return { konto, utloper: tilGrensen === null ? null : naa + Math.max(0, tilGrensen) }
}
