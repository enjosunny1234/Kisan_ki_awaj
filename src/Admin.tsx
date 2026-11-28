import { useState } from "react"

type SyncResult = {
  startedAt: string
  completedAt: string
  status: string
  rowsAdded: number
  errors: string[]
}

export default function Admin() {
  const [secret, setSecret] = useState("")
  const [result, setResult] = useState<SyncResult | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  async function syncNow() {
    setLoading(true)
    setError("")
    setResult(null)
    try {
      const response = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "x-admin-secret": secret },
      })
      const payload = await response.json() as SyncResult | { error: string }
      if (!response.ok || "error" in payload) throw new Error("error" in payload ? payload.error : "Sync failed.")
      setResult(payload)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sync failed.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="admin-shell">
      <section className="admin-card">
        <p className="admin-eyebrow">Kisan Awaaz · Private tools</p>
        <h1>Mandi data sync</h1>
        <p>Run a data.gov.in sync. The API key remains on the server.</p>
        <label htmlFor="admin-secret">Admin sync secret</label>
        <input
          id="admin-secret"
          type="password"
          autoComplete="current-password"
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
        />
        <button type="button" disabled={!secret || loading} onClick={() => void syncNow()}>
          {loading ? "Syncing…" : "Sync now"}
        </button>
        {error && <p className="admin-error" role="alert">{error}</p>}
        {result && (
          <pre className="admin-result">{JSON.stringify(result, null, 2)}</pre>
        )}
      </section>
    </main>
  )
}
