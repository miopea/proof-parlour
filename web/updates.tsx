import { useState, useEffect, useRef } from 'react'
import { Copy } from './copy'

type Release = { current: string; latest: string | null; available: boolean }
const day = 86400000
export function useUpdates(installed: boolean, check: () => Promise<Release>) {
  const [auto, setAuto] = useState(
    () => localStorage.getItem('studio.checkUpdates') === 'yes',
  )
  const [result, show] = useState<Release>()
  const [message, say] = useState('')
  const [busy, setBusy] = useState(false)
  const checking = useRef(false)
  const [last, stamp] = useState(
    () => Number(localStorage.getItem('studio.updateAttempt')) || 0,
  )
  async function refresh() {
    if (checking.current || !installed) return
    checking.current = true
    const time = Date.now()
    stamp(time)
    localStorage.setItem('studio.updateAttempt', String(time))
    setBusy(true)
    try {
      const info = await check()
      show(info)
      say(
        info.available
          ? 'Version ' +
              info.latest +
              ' is available. You have ' +
              info.current +
              '.'
          : info.latest
            ? 'No newer stable release. Installed version ' + info.current + '.'
            : 'No stable release is published. Installed version ' +
              info.current +
              '.',
      )
    } catch {
      say(
        'Could not verify the release. Check your connection or try the terminal command below.',
      )
    } finally {
      checking.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!installed || !auto) return
    const due = () => {
      const elapsed =
        Date.now() - Number(localStorage.getItem('studio.updateAttempt') || 0)
      if (!document.hidden && (elapsed < 0 || elapsed >= day)) void refresh()
    }
    due()
    const timer = setInterval(due, 60000)
    document.addEventListener('visibilitychange', due)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', due)
    }
  }, [installed, auto])
  return {
    available: installed && result?.available,
    panel: (
      <>
        <h3>Software updates</h3>
        {installed ? (
          <>
            <p>
              Check GitHub for signed stable releases. No project data is
              included. Installation always requires a separate command.
            </p>
            <label className="connectionSwitch">
              <input
                type="checkbox"
                checked={auto}
                onChange={(e) => {
                  localStorage.setItem(
                    'studio.checkUpdates',
                    e.target.checked ? 'yes' : 'no',
                  )
                  setAuto(e.target.checked)
                }}
              />
              Check daily while Studio is open in this browser
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void refresh()}
            >
              {busy ? 'Checking…' : 'Check now'}
            </button>
            <p role="status">{message}</p>
            {last > 0 && (
              <small>Last attempt · {new Date(last).toLocaleString()}</small>
            )}
            <Copy text="proofparlour update --check" />
            <p>
              Stop Studio and close connected agents before installing or
              rolling back.
            </p>
            <Copy text="proofparlour update" />
            <Copy text="proofparlour rollback" />
          </>
        ) : (
          <p>
            This build uses manual updates. Automatic checks require an installation from a signed release.
          </p>
        )}
      </>
    ),
  }
}
