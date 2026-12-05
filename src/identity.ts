/**
 * The identity of the repository a git URL points at: `owner/repo`, lowercased, whatever the spelling. It is
 * deliberately host-agnostic, so an SSH host alias (`git@github-work:owner/repo`) and the https URL of the same
 * repository are the same, and so are a `.git` suffix, a trailing slash, user names, passwords, ports and letter case.
 * Accepts `https://[user[:pw]@]host[:port]/owner/repo[.git][/]`, `ssh://[user@]host[:port]/owner/repo[.git]`, the scp
 * form `[user@]host:owner/repo[.git]`, and a local path (its last two segments). Undefined when there are not two
 * path segments to name a repository by.
 */
export function repositoryIdentity(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const text = url.trim();
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/[^/]*\/(.*)$/i.exec(text);
  // The scp form has a host, a colon and a path that does not begin with a slash; a Windows drive is not one.
  const scp = scheme ? null : /^(?:[^@/\s]+@)?[^@/:\s]{2,}:(?!\/)(.*)$/.exec(text);
  const path = scheme?.[1] ?? scp?.[1] ?? text;
  const segments = path.split(/[/\\]/).filter((segment) => segment !== '' && segment !== '.');
  const last = segments.at(-1)?.replace(/\.git$/i, '');
  const owner = segments.at(-2);
  return owner && last ? `${owner}/${last}`.toLowerCase() : undefined;
}
