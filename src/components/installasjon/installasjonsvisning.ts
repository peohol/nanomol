import { lagSignal } from '../../domain/signal'

/**
 * Veien inn til den midlertidige installasjonsprøven (Issue #673) fra
 * hovedmenyen. `Installasjonsprove` eier vinduet og hører etter her.
 */
const apne = lagSignal()

/** Åpner installasjonsprøven. */
export const apneInstallasjonsprove = () => apne.send()

/** Hører etter `apneInstallasjonsprove`. */
export const lyttEtterInstallasjonsprove = apne.lytt
