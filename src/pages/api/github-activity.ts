import type { APIRoute } from "astro"
import { getGitHubActivity } from "@/lib/github"

export const GET: APIRoute = async ({ url }) => {
  const refresh = url.searchParams.get("refresh") === "1"
  const data = await getGitHubActivity(refresh)

  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": refresh
        ? "no-store"
        : "public, max-age=300, s-maxage=600",
    },
  })
}
