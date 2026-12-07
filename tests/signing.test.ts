import {execFileSync, spawnSync} from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {generateKey} from 'openpgp';
import {expect, it} from 'vitest';

it('signs a Git commit with the requested older signing subkey', async () => {
  const {privateKey} = await generateKey({
    type: 'ecc',
    curve: 'curve25519Legacy',
    userIDs: [
      {name: 'Signing Test', email: 'signer@example.com'},
      {name: 'Signing Test', email: 'secondary@example.com'}
    ],
    date: new Date('2024-01-01'),
    subkeys: [
      {sign: true, date: new Date('2024-01-02')},
      {sign: true, date: new Date('2024-01-03')}
    ],
    format: 'object'
  });
  const fingerprint = privateKey.subkeys[0].getFingerprint();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-'));
  const env = {...process.env, GNUPGHOME: cwd, GIT_CONFIG_GLOBAL: path.join(cwd, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1'};
  const git = (...args: string[]) => execFileSync('git', args, {cwd, env, encoding: 'utf8'}).trim();
  try {
    git('init', '--quiet');
    if (process.platform === 'win32') {
      const [gpg] = execFileSync('where.exe', ['gpg.exe'], {encoding: 'utf8'}).trim().split(/\r?\n/);
      git('config', 'gpg.program', gpg);
    }
    execFileSync(process.execPath, [path.resolve(__dirname, '../dist/index.cjs')], {
      cwd,
      env: {
        ...env,
        GITHUB_STATE: '',
        GITHUB_OUTPUT: '',
        INPUT_GPG_PRIVATE_KEY: privateKey.armor(),
        INPUT_FINGERPRINT: fingerprint,
        INPUT_GIT_COMMITTER_EMAIL: 'secondary@example.com',
        INPUT_GIT_USER_SIGNINGKEY: 'true',
        INPUT_GIT_COMMIT_GPGSIGN: 'true',
        INPUT_GIT_TAG_GPGSIGN: 'false',
        INPUT_GIT_CONFIG_GLOBAL: 'false'
      }
    });
    git('commit', '--allow-empty', '-m', 'Verify signing subkey');
    expect(git('log', '-1', '--format=%GF')).toBe(fingerprint.toUpperCase());
    expect(git('log', '-1', '--format=%ce')).toBe('secondary@example.com');
  } finally {
    execFileSync('gpgconf', ['--kill', 'all'], {env});
    fs.rmSync(cwd, {recursive: true, force: true, maxRetries: 3});
  }
}, 30000);

it.each(['--local', '--global'])(
  'preserves the %s signing key when the committer email does not match',
  scope => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-'));
    const env = {...process.env, GNUPGHOME: cwd, GIT_CONFIG_GLOBAL: path.join(cwd, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1'};
    const git = (...args: string[]) => execFileSync('git', args, {cwd, env, encoding: 'utf8'}).trim();
    try {
      git('init', '--quiet');
      git('config', scope, 'user.signingkey', 'original-signing-key');
      const result = spawnSync(process.execPath, [path.resolve(__dirname, '../dist/index.cjs')], {
        cwd,
        encoding: 'utf8',
        env: {
          ...env,
          GITHUB_STATE: '',
          GITHUB_OUTPUT: '',
          INPUT_GPG_PRIVATE_KEY: fs.readFileSync(path.join(__dirname, 'fixtures/test-key.pgp'), 'utf8'),
          INPUT_GIT_COMMITTER_EMAIL: 'mismatch@example.com',
          INPUT_GIT_USER_SIGNINGKEY: 'true',
          INPUT_GIT_COMMIT_GPGSIGN: 'false',
          INPUT_GIT_TAG_GPGSIGN: 'false',
          INPUT_GIT_CONFIG_GLOBAL: String(scope === '--global')
        }
      });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('does not match any valid user ID on the GPG key');
      expect(git('config', scope, '--get', 'user.signingkey')).toBe('original-signing-key');
    } finally {
      execFileSync('gpgconf', ['--kill', 'all'], {env});
      fs.rmSync(cwd, {recursive: true, force: true, maxRetries: 3});
    }
  },
  30000
);
