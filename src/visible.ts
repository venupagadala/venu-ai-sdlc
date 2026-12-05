import { type GitHubRepository, type Manifest, forkRepositories } from './manifest.js';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What would make text posted on the public fork show on the upstream project, or notify someone there: a reference
 * to the project's issue, pull request or commit (`owner/repo#n`, `owner/repo@sha`, or a link to one of its issues,
 * pull requests, commits or discussions), and an `@` mention. Nothing is exempt, a code span included: Markdown's
 * rules for spans are subtle and a false refusal costs a reworded sentence where a missed one costs a notification.
 * Returns what to fix, or an empty list.
 */
export function upstreamVisible(text: string, project: GitHubRepository, mentions = true): string[] {
  const name = `${escapeRegExp(project.owner)}/${escapeRegExp(project.repo)}`;
  const found: string[] = [];
  if (new RegExp(`(?<![\\w.-])${name}(?:#\\d+|@[0-9a-f]{7,40})`, 'i').test(text)) {
    found.push('has an owner/repo#n or owner/repo@sha reference to the upstream project, which would show on its timeline; write "upstream issue <n>" without a # or a link');
  }
  if (new RegExp(`github\\.com/${name}/(?:issues|pulls?|commits?|discussions)\\b`, 'i').test(text)) {
    found.push('links to the upstream project\'s issues, pull requests or commits, which would show on its timeline; write "upstream issue <n>" without a link');
  }
  if (mentions && /(?<![A-Za-z0-9._+-])@[A-Za-z0-9]/.test(text)) {
    found.push('has an @ followed by a name, which would notify someone, also inside backticks; reword it without the @');
  }
  return found;
}

/** What a commit message adds to that: a bare `#n`, which GitHub can show on the upstream issue of that number. */
export function commitMessageVisible(message: string, project: GitHubRepository): string[] {
  const found = upstreamVisible(message, project, false);
  if (/(?<!\w)#\d+/.test(message)) found.push('has a bare #<number>, which GitHub can show on the upstream issue of that number; write "upstream issue <number>" and let the human link the issue in the upstream pull request');
  return found;
}

/**
 * True, after saying why, when a fork's text bound for the public fork would show on or notify the upstream project.
 * Does nothing outside a fork. `what` names the text for the message.
 */
export function refusedUpstreamVisible(manifest: Manifest, action: string, texts: Record<string, string>): boolean {
  const project = forkRepositories(manifest)?.project;
  if (!project) return false;
  let refused = false;
  for (const [what, text] of Object.entries(texts)) {
    for (const problem of upstreamVisible(text, project)) {
      console.error(`cannot ${action}: the ${what} ${problem}`);
      refused = true;
    }
  }
  return refused;
}
