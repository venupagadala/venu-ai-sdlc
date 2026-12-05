import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repositoryIdentity } from './identity.js';

test('repositoryIdentity is owner/repo, lowercased, for every spelling of a git URL, and the same for all of them (#21 AC3)', () => {
  const spellings = [
    'https://github.com/Owner/Repo',
    'https://github.com/owner/repo.git',
    'https://github.com/owner/repo/',
    'https://github.com/owner/repo.git/',
    'HTTPS://GITHUB.COM/OWNER/REPO.GIT',
    'http://github.com/owner/repo',
    'https://user@github.com/owner/repo',
    'https://user:pw@github.com/owner/repo.git',
    'https://github.com:8443/owner/repo',
    'ssh://git@github.com/owner/repo',
    'ssh://git@github.com:22/owner/repo.git',
    'ssh://github.com/owner/repo/',
    'git@github.com:owner/repo.git',
    'git@github.com:owner/repo',
    'git@github-work:owner/repo.git',
    'github-work:Owner/Repo/',
    'gh:owner/repo',
    '/srv/git/owner/repo.git',
    '/srv/git/owner/repo/',
    'file:///srv/git/owner/repo.git',
    '../owner/repo',
  ];
  for (const url of spellings) assert.equal(repositoryIdentity(url), 'owner/repo', url);
});

test('repositoryIdentity keeps repositories apart and gives nothing for a URL that names none (#21 AC3)', () => {
  assert.notEqual(repositoryIdentity('https://github.com/owner/repo'), repositoryIdentity('https://github.com/owner/other'));
  assert.notEqual(repositoryIdentity('https://github.com/owner/repo'), repositoryIdentity('https://github.com/other/repo'));
  assert.equal(repositoryIdentity('https://github.com/owner/repo.github'), 'owner/repo.github');
  assert.equal(repositoryIdentity('git@gitlab.com:group/sub/repo.git'), 'sub/repo');
  for (const url of [undefined, '', 'own-alias', 'https://github.com/', 'https://github.com/owner', 'git@github.com:repo']) assert.equal(repositoryIdentity(url), undefined, String(url));
});
