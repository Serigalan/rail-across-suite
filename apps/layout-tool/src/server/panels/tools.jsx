import { Suspense, lazy } from 'react'
import GndSection from '../../core/components/panels/dataExchange/GndSection'

// The panels of the DB ASCII interface as sections in core's data exchange
// (`importSections`, Paket L). The importer is its own chunk (R9.1), loaded
// the first time it is opened.
const MdbSection = lazy(() => import('./MdbSection'))

/** The Access database, converted by the server: the server version only. */
export function MdbImport({ onReport }) {
  return <Suspense fallback={null}><MdbSection kind="mdb" onReport={onReport} /></Suspense>
}

/** The same, every chain written into one DB_REF plane: the server version only. */
export function MdbDbrefImport({ onReport }) {
  return <Suspense fallback={null}><MdbSection kind="dbref" onReport={onReport} /></Suspense>
}

/** The interface's text file (MDB ASCII) in and out, read and written in the browser: both versions. */
export function GndAsciiExchange({ onReport }) {
  return (
    <>
      <Suspense fallback={null}><MdbSection kind="ascii" onReport={onReport} /></Suspense>
      <GndSection />
    </>
  )
}
