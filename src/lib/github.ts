import type { CalendarDay } from "@/components/ui/calendar-heatmap"

export const GITHUB_USERNAME = "adarshpadhan"

export interface GitHubProfile {
  login: string
  name: string
  avatarUrl: string
  htmlUrl: string
  publicRepos: number
  followers: number
  following: number
  createdAt: string
}

export interface GitHubRepo {
  name: string
  htmlUrl: string
  description: string
  language: string
  stars: number
  forks: number
  pushedAt: string
}

export interface GitHubCommit {
  repo: string
  sha: string
  message: string
  date: string
  url: string
}

export interface LanguageStat {
  language: string
  count: number
  share: number
}

export interface GitHubActivityPayload {
  profile: GitHubProfile
  repos: GitHubRepo[]
  languages: LanguageStat[]
  contributions: CalendarDay[]
  recentCommits: GitHubCommit[]
  totalContributions: number
  activeDays: number
  totalStars: number
  totalForks: number
  fetchedAt: string
  source: "live" | "fallback"
}

const HEADERS = {
  "User-Agent": "adarsh-portfolio-app",
  Accept: "application/vnd.github+json",
}

const CACHE_TTL_MS = 10 * 60 * 1000
let cached: { at: number; data: GitHubActivityPayload } | null = null

// Verified snapshot from github.com/adarshpadhan (used only if live fetch fails or is rate-limited)
const FALLBACK_CONTRIB_COUNTS: Record<string, number> = {
  "2026-08-28": 2,
  "2026-09-18": 17,
  "2026-09-19": 4,
  "2026-09-20": 3,
  "2026-09-24": 4,
  "2026-11-25": 2,
}

function buildFallbackContributions(): CalendarDay[] {
  const end = new Date()
  const endUtc = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())
  const dayMs = 86_400_000
  const days: CalendarDay[] = []
  for (let i = 364; i >= 0; i -= 1) {
    const t = endUtc - i * dayMs
    const iso = new Date(t).toISOString().slice(0, 10)
    days.push({ t, value: FALLBACK_CONTRIB_COUNTS[iso] ?? 0 })
  }
  return days
}

const FALLBACK_PAYLOAD: GitHubActivityPayload = {
  profile: {
    login: "adarshpadhan",
    name: "Adarsh Kumar Padhan",
    avatarUrl: "https://avatars.githubusercontent.com/u/179389720?v=4",
    htmlUrl: "https://github.com/adarshpadhan",
    publicRepos: 9,
    followers: 1,
    following: 2,
    createdAt: "2024-08-25T13:57:16Z",
  },
  repos: [
    {
      name: "tailscale-esp32",
      htmlUrl: "https://github.com/adarshpadhan/tailscale-esp32",
      description: "Pure-Rust Tailscale client for ESP32-S3: ts2021 control, WireGuard IPv4/IPv6, DERP relay, disco hole punching, IPv6 underlay",
      language: "Rust",
      stars: 0,
      forks: 0,
      pushedAt: "2026-11-25T13:15:49Z",
    },
    {
      name: "mcp-docs-library",
      htmlUrl: "https://github.com/adarshpadhan/mcp-docs-library",
      description: "Open-source MCP college document library for AI study clients",
      language: "TypeScript",
      stars: 0,
      forks: 0,
      pushedAt: "2026-09-24T08:07:36Z",
    },
    {
      name: "adarsh-portfolio",
      htmlUrl: "https://github.com/adarshpadhan/adarsh-portfolio",
      description: "Adarsh Kumar Padhan personal developer portfolio built with Astro",
      language: "Astro",
      stars: 0,
      forks: 0,
      pushedAt: "2026-09-19T13:25:58Z",
    },
    {
      name: "Whatsapp_Direct",
      htmlUrl: "https://github.com/adarshpadhan/Whatsapp_Direct",
      description: "Android app for starting WhatsApp chats directly from a phone number.",
      language: "Code",
      stars: 0,
      forks: 0,
      pushedAt: "2026-09-18T15:36:54Z",
    },
    {
      name: "llm-chat-app-template",
      htmlUrl: "https://github.com/adarshpadhan/llm-chat-app-template",
      description: "A Cloudflare Workers AI chat application template with streaming responses.",
      language: "JavaScript",
      stars: 0,
      forks: 0,
      pushedAt: "2025-08-06T08:17:50Z",
    },
    {
      name: "multiplayer-globe-template",
      htmlUrl: "https://github.com/adarshpadhan/multiplayer-globe-template",
      description: "Real-time visitor globe powered by Cloudflare Durable Objects and PartyKit.",
      language: "TypeScript",
      stars: 0,
      forks: 0,
      pushedAt: "2025-08-06T08:04:54Z",
    },
    {
      name: "chat-room",
      htmlUrl: "https://github.com/adarshpadhan/chat-room",
      description: "Real-time chat room powered by Cloudflare Durable Objects and PartyKit.",
      language: "TypeScript",
      stars: 0,
      forks: 0,
      pushedAt: "2025-05-12T06:23:32Z",
    },
    {
      name: "openauth",
      htmlUrl: "https://github.com/adarshpadhan/openauth",
      description: "Cloudflare Workers OpenAuth server template with D1-backed authentication.",
      language: "TypeScript",
      stars: 0,
      forks: 0,
      pushedAt: "2025-05-12T05:53:57Z",
    },
  ],
  languages: [
    { language: "TypeScript", count: 4, share: 57 },
    { language: "Rust", count: 1, share: 14 },
    { language: "Astro", count: 1, share: 14 },
    { language: "JavaScript", count: 1, share: 14 },
  ],
  contributions: buildFallbackContributions(),
  recentCommits: [
    {
      repo: "tailscale-esp32",
      sha: "74c0554",
      message: "Tailscale ESP32-S3 client v0.1.0",
      date: "2026-11-25T13:14:29Z",
      url: "https://github.com/adarshpadhan/tailscale-esp32/commit/74c0554",
    },
    {
      repo: "mcp-docs-library",
      sha: "f536714",
      message: "fix: align MLX image token mask",
      date: "2026-09-24T07:06:31Z",
      url: "https://github.com/adarshpadhan/mcp-docs-library/commit/f536714",
    },
    {
      repo: "mcp-docs-library",
      sha: "928080b",
      message: "fix: adapt MLX OCR runner to current APIs",
      date: "2026-09-24T07:05:54Z",
      url: "https://github.com/adarshpadhan/mcp-docs-library/commit/928080b",
    },
    {
      repo: "mcp-docs-library",
      sha: "d8aa20d",
      message: "feat: migrate OCR ingestion to MLX",
      date: "2026-09-24T06:10:40Z",
      url: "https://github.com/adarshpadhan/mcp-docs-library/commit/d8aa20d",
    },
    {
      repo: "mcp-docs-library",
      sha: "583523a",
      message: "feat: add local OCR ingestion pipeline",
      date: "2026-09-24T05:31:33Z",
      url: "https://github.com/adarshpadhan/mcp-docs-library/commit/583523a",
    },
    {
      repo: "mcp-docs-library",
      sha: "f06c1e2",
      message: "feat: add OAuth MCP and Cloudflare deployment support",
      date: "2026-09-20T08:02:44Z",
      url: "https://github.com/adarshpadhan/mcp-docs-library/commit/f06c1e2",
    },
    {
      repo: "adarsh-portfolio",
      sha: "e9c5032",
      message: "Remove unused public assets",
      date: "2026-09-19T13:25:57Z",
      url: "https://github.com/adarshpadhan/adarsh-portfolio/commit/e9c5032",
    },
    {
      repo: "adarsh-portfolio",
      sha: "b1bdc93",
      message: "Fix mobile responsive layout",
      date: "2026-09-19T13:00:35Z",
      url: "https://github.com/adarshpadhan/adarsh-portfolio/commit/b1bdc93",
    },
  ],
  totalContributions: 32,
  activeDays: 6,
  totalStars: 0,
  totalForks: 0,
  fetchedAt: new Date().toISOString(),
  source: "fallback",
}

function parseContributionsHtml(html: string): CalendarDay[] {
  const tooltips = new Map<string, number>()
  const tipRegex = /<tool-tip[^>]*for="([^"]+)"[^>]*>([\s\S]*?)<\/tool-tip>/g
  let tipMatch: RegExpExecArray | null
  while ((tipMatch = tipRegex.exec(html)) !== null) {
    const id = tipMatch[1]
    const text = tipMatch[2].trim()
    const countMatch = text.match(/(\d+)\s+contribution/i)
    tooltips.set(id, countMatch ? Number(countMatch[1]) : 0)
  }

  const days: CalendarDay[] = []
  const tdRegex = /<td[^>]*class="[^"]*ContributionCalendar-day[^"]*"[^>]*>/g
  let tdMatch: RegExpExecArray | null
  while ((tdMatch = tdRegex.exec(html)) !== null) {
    const tag = tdMatch[0]
    const dateMatch = tag.match(/data-date="(\d{4}-\d{2}-\d{2})"/)
    if (!dateMatch) continue
    const [y, m, d] = dateMatch[1].split("-").map(Number)
    const t = Date.UTC(y, m - 1, d)
    const idMatch = tag.match(/id="([^"]+)"/)
    let value = 0
    if (idMatch && tooltips.has(idMatch[1])) {
      value = tooltips.get(idMatch[1]) ?? 0
    } else {
      const levelMatch = tag.match(/data-level="(\d+)"/)
      value = levelMatch ? Number(levelMatch[1]) : 0
    }
    days.push({ t, value })
  }

  days.sort((a, b) => a.t - b.t)
  return days
}

function computeLanguages(repos: GitHubRepo[]): LanguageStat[] {
  const counts = new Map<string, number>()
  for (const r of repos) {
    if (!r.language || r.language === "Code") continue
    counts.set(r.language, (counts.get(r.language) ?? 0) + 1)
  }
  const total = Array.from(counts.values()).reduce((sum, n) => sum + n, 0) || 1
  return Array.from(counts.entries())
    .map(([language, count]) => ({
      language,
      count,
      share: Math.round((count / total) * 100),
    }))
    .sort((a, b) => b.count - a.count)
}

export async function getGitHubActivity(forceRefresh = false): Promise<GitHubActivityPayload> {
  if (!forceRefresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.data
  }

  try {
    const [profileRes, reposRes, contribRes] = await Promise.all([
      fetch(`https://api.github.com/users/${GITHUB_USERNAME}`, { headers: HEADERS }),
      fetch(`https://api.github.com/users/${GITHUB_USERNAME}/repos?per_page=100&sort=pushed`, {
        headers: HEADERS,
      }),
      fetch(`https://github.com/users/${GITHUB_USERNAME}/contributions`, {
        headers: { "User-Agent": "adarsh-portfolio-app" },
      }),
    ])

    if (!profileRes.ok || !reposRes.ok) {
      throw new Error(`GitHub API returned ${profileRes.status}/${reposRes.status}`)
    }

    const rawProfile = (await profileRes.json()) as {
      login: string
      name?: string
      avatar_url: string
      html_url: string
      public_repos: number
      followers: number
      following: number
      created_at: string
    }

    const rawRepos = (await reposRes.json()) as Array<{
      name: string
      html_url: string
      description: string | null
      language: string | null
      stargazers_count: number
      forks_count: number
      fork: boolean
      pushed_at: string
    }>

    const repos: GitHubRepo[] = rawRepos
      .filter((r) => !r.fork && r.name.toLowerCase() !== GITHUB_USERNAME.toLowerCase())
      .sort((a, b) => new Date(b.pushed_at).getTime() - new Date(a.pushed_at).getTime())
      .map((r) => ({
        name: r.name,
        htmlUrl: r.html_url,
        description: r.description || "An open-source project by Adarsh Kumar Padhan.",
        language: r.language || "Code",
        stars: r.stargazers_count || 0,
        forks: r.forks_count || 0,
        pushedAt: r.pushed_at,
      }))

    let contributions: CalendarDay[] = []
    if (contribRes.ok) {
      const html = await contribRes.text()
      contributions = parseContributionsHtml(html)
    }
    if (!contributions.length) {
      contributions = buildFallbackContributions()
    }

    // Fetch latest commits from the 5 most recently pushed repos in parallel
    const commitTargetRepos = repos.slice(0, 5)
    const commitResults = await Promise.all(
      commitTargetRepos.map(async (repo) => {
        try {
          const res = await fetch(
            `https://api.github.com/repos/${GITHUB_USERNAME}/${repo.name}/commits?per_page=5`,
            { headers: HEADERS },
          )
          if (!res.ok) return []
          const commits = (await res.json()) as Array<{
            sha: string
            html_url: string
            commit: { message: string; author?: { date?: string }; committer?: { date?: string } }
          }>
          return commits.map((c) => ({
            repo: repo.name,
            sha: c.sha.slice(0, 7),
            message: c.commit.message.split("\n")[0],
            date: c.commit.author?.date || c.commit.committer?.date || repo.pushedAt,
            url: c.html_url,
          }))
        } catch {
          return []
        }
      }),
    )

    const recentCommits = commitResults
      .flat()
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 10)

    const totalContributions = contributions.reduce((sum, d) => sum + d.value, 0)
    const activeDays = contributions.filter((d) => d.value > 0).length
    const totalStars = repos.reduce((sum, r) => sum + r.stars, 0)
    const totalForks = repos.reduce((sum, r) => sum + r.forks, 0)

    const payload: GitHubActivityPayload = {
      profile: {
        login: rawProfile.login,
        name: rawProfile.name || "Adarsh Kumar Padhan",
        avatarUrl: rawProfile.avatar_url,
        htmlUrl: rawProfile.html_url,
        publicRepos: rawProfile.public_repos,
        followers: rawProfile.followers,
        following: rawProfile.following,
        createdAt: rawProfile.created_at,
      },
      repos,
      languages: computeLanguages(repos),
      contributions,
      recentCommits: recentCommits.length ? recentCommits : FALLBACK_PAYLOAD.recentCommits,
      totalContributions,
      activeDays,
      totalStars,
      totalForks,
      fetchedAt: new Date().toISOString(),
      source: contribRes.ok ? "live" : "fallback",
    }

    cached = { at: Date.now(), data: payload }
    return payload
  } catch {
    return {
      ...FALLBACK_PAYLOAD,
      contributions: buildFallbackContributions(),
    }
  }
}
