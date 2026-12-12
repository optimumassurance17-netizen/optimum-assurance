import { expect, test } from "@playwright/test"

test("robots.txt refuse l’entraînement IA sans bloquer les robots de recherche", async ({ request }) => {
  const response = await request.get("/robots.txt")
  expect(response.ok()).toBe(true)
  expect(response.headers()["content-type"]).toMatch(/^text\/plain\b/)

  const robots = await response.text()
  const groups = robots.trim().split(/\r?\n[ \t]*\r?\n/)
  const groupFor = (agent: string) =>
    groups.filter((group) => group.split(/\r?\n/).some((line) => line.toLowerCase() === `user-agent: ${agent.toLowerCase()}`))

  for (const agent of ["GPTBot", "ClaudeBot", "CCBot", "Applebot-Extended", "Google-Extended", "__usage_ai-training"]) {
    const matches = groupFor(agent)
    expect(matches, agent).toHaveLength(1)
    expect(matches[0].split(/\r?\n/).filter((line) => /^(Allow|Disallow):/i.test(line)), agent)
      .toEqual(["Disallow: /"])
  }

  for (const agent of ["Googlebot", "Googlebot-Image", "bingbot", "OAI-SearchBot", "Claude-SearchBot", "Applebot"]) {
    expect(groupFor(agent), agent).toHaveLength(0)
  }

  const wildcard = groupFor("*")
  expect(wildcard).toHaveLength(1)
  expect(wildcard[0].split(/\r?\n/).filter((line) => /^(Allow|Disallow):/i.test(line)))
    .toEqual(["Allow: /", "Allow: /api/auth/", "Disallow: /api/"])

  expect(robots).toMatch(/^Sitemap: https?:\/\/\S+\/sitemap\.xml\r?$/m)
  expect(robots.match(/^Sitemap:/gm)).toHaveLength(1)
  expect((await request.get("/gsc-sitemap.xml")).ok()).toBe(true)
  expect((await request.get("/llms.txt")).ok()).toBe(true)
})
