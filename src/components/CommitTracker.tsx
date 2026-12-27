import * as React from "react"
import { ArrowUpRight, GitCommitHorizontal, RefreshCw } from "lucide-react"
import CalendarHeatmap from "@/components/ui/calendar-heatmap"
import type { ChartStatus } from "@/components/ui/calendar-heatmap-utils/chart-engine"
import type { GitHubActivityPayload } from "@/lib/github"

const DATE_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
})

export interface CommitTrackerProps {
  initialData: GitHubActivityPayload
  showCommits?: boolean
  compact?: boolean
}

export default function CommitTracker({
  initialData,
  showCommits = true,
  compact = false,
}: CommitTrackerProps) {
  const [data, setData] = React.useState<GitHubActivityPayload>(initialData)
  const [status, setStatus] = React.useState<ChartStatus>("ready")
  const [syncing, setSyncing] = React.useState(false)
  const [announcement, setAnnouncement] = React.useState("")

  const refresh = React.useCallback(async () => {
    setSyncing(true)
    setStatus("loading")
    setAnnouncement("Syncing GitHub activity.")
    try {
      const res = await fetch("/api/github-activity?refresh=1")
      if (!res.ok) throw new Error("Request failed")
      const next = (await res.json()) as GitHubActivityPayload
      setData(next)
      setStatus("ready")
      setAnnouncement(
        `GitHub activity updated: ${next.totalContributions} contributions across ${next.activeDays} active days.`,
      )
    } catch {
      setStatus("error")
      setAnnouncement("Failed to sync GitHub activity. You can retry.")
    } finally {
      setSyncing(false)
    }
  }, [])

  return (
    <div className="commit-tracker">
      <div className="tracker-card">
        <div className="tracker-card-head">
          <div className="tracker-metrics">
            <div className="tracker-metric">
              <strong>{data.totalContributions}</strong>
              <span>Contributions (1Y)</span>
            </div>
            <div className="tracker-metric">
              <strong>{data.activeDays}</strong>
              <span>Active Days</span>
            </div>
            <div className="tracker-metric">
              <strong>{data.profile.publicRepos}</strong>
              <span>Public Repos</span>
            </div>
          </div>

          <div className="tracker-actions">
            <span className="tracker-source">
              <span className={data.source === "live" ? "live-dot" : "live-dot muted"} aria-hidden="true" />
              {data.source === "live" ? "Live GitHub" : "Snapshot"}
            </span>
            <button
              type="button"
              className="tracker-sync-btn"
              onClick={refresh}
              disabled={syncing}
              aria-label={syncing ? "Syncing GitHub activity" : "Sync GitHub activity"}
            >
              <RefreshCw size={12} className={syncing ? "spin-icon" : ""} aria-hidden="true" />
              <span>{syncing ? "Syncing" : "Sync"}</span>
            </button>
          </div>
          <span className="visually-hidden" role="status" aria-live="polite">
            {announcement}
          </span>
        </div>

        <div className="tracker-heatmap-wrap">
          <CalendarHeatmap
            data={data.contributions}
            cell={compact ? 16 : 19}
            label="contributions"
            hue="var(--heatmap-accent)"
            status={status}
            onRetry={refresh}
          />
        </div>
      </div>

      {showCommits ? (
        <div className="commits-panel">
          <div className="commits-head">
            <h3>
              <GitCommitHorizontal size={14} aria-hidden="true" />
              <span>Recent Commits</span>
            </h3>
            <a
              href={`${data.profile.htmlUrl}?tab=repositories`}
              target="_blank"
              rel="noreferrer"
              className="commits-all-link"
            >
              All repos <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          </div>

          <ol className="commits-list">
            {data.recentCommits.slice(0, 6).map((commit) => (
              <li key={`${commit.repo}-${commit.sha}`}>
                <a
                  href={commit.url}
                  target="_blank"
                  rel="noreferrer"
                  className="commit-row"
                >
                  <div className="commit-main">
                    <span className="commit-msg">{commit.message}</span>
                    <span className="commit-meta">
                      <span className="commit-repo">{commit.repo}</span>
                      <span className="commit-sep" aria-hidden="true">·</span>
                      <code className="commit-sha">{commit.sha}</code>
                    </span>
                  </div>
                  <div className="commit-right">
                    <time dateTime={commit.date}>
                      {DATE_FMT.format(new Date(commit.date))}
                    </time>
                    <ArrowUpRight size={14} className="commit-arrow" aria-hidden="true" />
                  </div>
                </a>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  )
}
