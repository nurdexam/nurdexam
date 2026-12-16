import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await fs.readFile(path.join(__dirname, "config.json"), "utf8"));

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log("No GITHUB_TOKEN found. Skipping fetch — renderer will use sample data.");
  process.exit(0);
}

const query = `
query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
          }
        }
      }
    }
  }
}
`;

async function fetchGitHubData() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "nurdexam-profile-generator",
    },
    body: JSON.stringify({
      query,
      variables: { login: config.username },
    }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const contrib = user.contributionsCollection;
  const days = contrib.contributionCalendar.weeks.flatMap((w) => w.contributionDays);

  // Aggregate stars & languages
  let totalStars = 0;
  const langMap = new Map();

  for (const repo of user.repositories.nodes) {
    totalStars += repo.stargazerCount;
    for (const edge of repo.languages.edges) {
      const prev = langMap.get(edge.node.name) || { size: 0, color: edge.node.color };
      langMap.set(edge.node.name, { size: prev.size + edge.size, color: edge.node.color });
    }
  }

  const languages = Array.from(langMap.entries())
    .map(([name, info]) => ({ name, size: info.size, color: info.color }))
    .sort((a, b) => b.size - a.size);

  // Calculate streaks
  let longestStreak = { count: 0, start: "", end: "" };
  let tempStreak = { count: 0, start: "", end: "" };

  for (const day of days) {
    if (day.contributionCount > 0) {
      if (tempStreak.count === 0) tempStreak.start = day.date;
      tempStreak.count++;
      tempStreak.end = day.date;
      if (tempStreak.count > longestStreak.count) {
        longestStreak = { ...tempStreak };
      }
    } else {
      tempStreak = { count: 0, start: "", end: "" };
    }
  }

  // Current streak (from latest day backwards, allowing today to be 0)
  let currentStreak = { count: 0, start: "", end: "" };
  let idx = days.length - 1;
  if (idx >= 0 && days[idx].contributionCount === 0) idx--;
  while (idx >= 0 && days[idx].contributionCount > 0) {
    if (currentStreak.count === 0) currentStreak.end = days[idx].date;
    currentStreak.start = days[idx].date;
    currentStreak.count++;
    idx--;
  }

  const output = {
    isSample: false,
    fetchedAt: new Date().toISOString(),
    stats: {
      commits: contrib.totalCommitContributions + contrib.restrictedContributionsCount,
      prs: contrib.totalPullRequestContributions,
      issues: contrib.totalIssueContributions,
      stars: totalStars,
      repos: user.repositories.totalCount,
      followers: user.followers.totalCount,
    },
    languages,
    calendar: {
      totalContributions: contrib.contributionCalendar.totalContributions,
      weeks: contrib.contributionCalendar.weeks,
      longestStreak,
      currentStreak,
    },
  };

  const outDir = path.join(__dirname, "data");
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, "github.json"), JSON.stringify(output, null, 2));
  console.log(`Saved GitHub data for @${config.username} to profile/data/github.json`);
}

fetchGitHubData().catch((err) => {
  console.error(err);
  process.exit(1);
});