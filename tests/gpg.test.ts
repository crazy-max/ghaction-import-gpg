import {describe, expect, it, vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as exec from '@actions/exec';

import * as gpg from '../src/gpg';
import {parseKeygripFromGpgColonsOutput} from '../src/gpg';

vi.mock('@actions/exec', {spy: true});

const fixturesDir = path.join(__dirname, 'fixtures');

const userInfos = [
  {
    key: 'test-key',
    pgp: fs.readFileSync(path.join(fixturesDir, 'test-key.pgp'), {encoding: 'utf8', flag: 'r'}),
    pgp_base64: fs.readFileSync(path.join(fixturesDir, 'test-key-base64.pgp'), {encoding: 'utf8', flag: 'r'}),
    passphrase: fs.readFileSync(path.join(fixturesDir, 'test-key.pass'), {encoding: 'utf8', flag: 'r'}),
    name: 'Joe Tester',
    email: 'joe@foo.bar',
    keyID: '7D851EB72D73BDA0',
    primary_key_fingerprint: '27571A53B86AF0C799B38BA77D851EB72D73BDA0',
    fingerprint: '27571A53B86AF0C799B38BA77D851EB72D73BDA0',
    fingerprints: ['27571A53B86AF0C799B38BA77D851EB72D73BDA0', '5A282E1460C0BC419615D34DD523BD50DD70B0BA'],
    keygrips: ['3E2D1142AA59E08E16B7E2C64BA6DDC773B1A627', 'BA83FC8947213477F28ADC019F6564A956456163']
  },
  {
    key: 'test-subkey',
    pgp: fs.readFileSync(path.join(fixturesDir, 'test-subkey.pgp'), {encoding: 'utf8', flag: 'r'}),
    pgp_base64: fs.readFileSync(path.join(fixturesDir, 'test-subkey-base64.pgp'), {encoding: 'utf8', flag: 'r'}),
    passphrase: fs.readFileSync(path.join(fixturesDir, 'test-subkey.pass'), {encoding: 'utf8', flag: 'r'}),
    name: 'Joe Bar',
    email: 'joe@bar.foo',
    keyID: '6071D218380FDCC8',
    primary_key_fingerprint: '87F257B89CE462100BEC0FFE6071D218380FDCC8',
    fingerprint: 'C17D11ADF199F12A30A0910F1F80449BE0B08CB8',
    fingerprints: ['87F257B89CE462100BEC0FFE6071D218380FDCC8', 'C17D11ADF199F12A30A0910F1F80449BE0B08CB8'],
    keygrips: ['F5C3ABFAAB36B427FD98C4EDD0387E08EA1E8092', 'DEE0FC98F441519CA5DE5D79773CB29009695FEB']
  }
];

describe.each(['getKeygrips', 'getKeygrip'] as const)('%s', name => {
  const lookup = gpg[name];
  const fingerprint = userInfos[0].fingerprint;

  it('propagates the GnuPG listing error', async () => {
    vi.mocked(exec.getExecOutput).mockResolvedValueOnce({exitCode: 2, stdout: '', stderr: 'gpg: error reading keyring'});
    await expect(lookup(fingerprint)).rejects.toThrow('gpg: error reading keyring');
  });

  it.each(['', `fpr:::::::::${fingerprint}:\ngrp::::::::::\ngrp:::::::::${userInfos[0].keygrips[1]}:`])('reports the fingerprint when a keygrip is missing (case %#)', async stdout => {
    vi.mocked(exec.getExecOutput).mockResolvedValueOnce({exitCode: 0, stdout, stderr: ''});
    await expect(lookup(fingerprint)).rejects.toThrow(`No keygrip found for fingerprint ${fingerprint}`);
  });
});

it('does not use a different subkey when the matching fingerprint has no keygrip', async () => {
  const {fingerprints, keygrips} = userInfos[0];
  const stdout = [`fpr:::::::::${fingerprints[0]}:`, `fpr:::::::::${fingerprints[1]}:`, `grp:::::::::${keygrips[1]}:`].join('\n');
  vi.mocked(exec.getExecOutput).mockResolvedValueOnce({exitCode: 0, stdout, stderr: ''});
  await expect(gpg.getKeygrip(fingerprints[0])).rejects.toThrow(`No keygrip found for fingerprint ${fingerprints[0]}`);
});

it('propagates a trust command failure with empty stderr', async () => {
  vi.mocked(exec.getExecOutput).mockResolvedValueOnce({exitCode: 2, stdout: '', stderr: ''});
  await expect(gpg.setTrustLevel(userInfos[0].keyID, '5')).rejects.toThrow('gpg exited with code 2');
});

describe('getVersion', () => {
  it('returns GnuPG and libgcrypt version', async () => {
    await gpg.getVersion().then(version => {
      expect(version.gnupg).not.toEqual('');
      expect(version.libgcrypt).not.toEqual('');
    });
  });
});

describe('getDirs', () => {
  it('returns GnuPG dirs', async () => {
    await gpg.getDirs().then(dirs => {
      expect(dirs.libdir).not.toEqual('');
      expect(dirs.datadir).not.toEqual('');
      expect(dirs.homedir).not.toEqual('');
    });
  });
});

describe('configureAgent', () => {
  it('rejects when the configuration cannot be written', async () => {
    await expect(gpg.configureAgent(__filename, gpg.agentConfig)).rejects.toThrow();
  });

  it('configures GnuPG agent', async () => {
    await expect(gpg.configureAgent(await gpg.getHome(), gpg.agentConfig)).resolves.toBeUndefined();
  });
});

for (const userInfo of userInfos) {
  // eslint-disable-next-line vitest/valid-title
  describe(userInfo.key, () => {
    describe('importKey', () => {
      it('imports key (as armored string) to GnuPG', async () => {
        await gpg.importKey(userInfo.pgp).then(output => {
          expect(output).not.toEqual('');
        });
      });
      it('imports key (as base64 string) to GnuPG', async () => {
        await gpg.importKey(userInfo.pgp_base64).then(output => {
          expect(output).not.toEqual('');
        });
      });
    });

    describe('getKeygrips', () => {
      it('returns the keygrips', async () => {
        await gpg.importKey(userInfo.pgp);
        await gpg.getKeygrips(userInfo.fingerprint).then(keygrips => {
          expect(keygrips.length).toEqual(userInfo.keygrips.length);
          for (let i = 0; i < keygrips.length; i++) {
            expect(keygrips[i]).toEqual(userInfo.keygrips[i]);
          }
        });
      });
    });

    describe('getKeygrip', () => {
      it('returns the keygrip for a given fingerprint', async () => {
        await gpg.importKey(userInfo.pgp);
        for (const {idx, fingerprint} of userInfo.fingerprints.map((fingerprint, idx) => ({idx, fingerprint}))) {
          await gpg.getKeygrip(fingerprint.toLowerCase()).then(keygrip => {
            expect(keygrip.length).toEqual(userInfo.keygrips[idx].length);
            expect(keygrip).toEqual(userInfo.keygrips[idx]);
          });
        }
      });
    });

    describe('presetPassphrase', () => {
      it('presets passphrase', async () => {
        await gpg.importKey(userInfo.pgp);
        await gpg.configureAgent(await gpg.getHome(), gpg.agentConfig);
        for (const keygrip of await gpg.getKeygrips(userInfo.fingerprint)) {
          await gpg.presetPassphrase(keygrip, userInfo.passphrase).then(output => {
            expect(output).not.toEqual('');
          });
        }
      });
    });

    describe('setTrustLevel', () => {
      it.each(['1', '2', '3', '4', '5'])('sets ownertrust for level %s', async level => {
        await gpg.importKey(userInfo.pgp);
        await gpg.setTrustLevel(userInfo.keyID, level);
        const ownertrust = execFileSync('gpg', ['--export-ownertrust'], {encoding: 'utf8'});
        // GnuPG exports ownertrust as 2 through 6 for menu choices 1 through 5.
        expect(ownertrust.split(/\r?\n/)).toContain(`${userInfo.primary_key_fingerprint}:${Number(level) + 1}:`);
      });
    });
  });
}

describe('deleteImportedKeys', () => {
  describe.each(userInfos)('$key', key => {
    it.each(['absent', 'public', 'secret'])('preserves the original %s key state', async initial => {
      const other = userInfos.find(info => info !== key)!;
      const gnupg = (...args: string[]) => execFileSync('gpg', ['--batch', ...args], {encoding: 'utf8'});
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cleanup-'));
      const previousHome = process.env.GNUPGHOME;
      process.env.GNUPGHOME = home;
      try {
        await gpg.importKey(other.pgp);
        if (initial !== 'absent') {
          await gpg.importKey(key.pgp);
        }
        if (initial === 'public') {
          gnupg('--yes', '--delete-secret-keys', key.primary_key_fingerprint);
        }
        let cleanup: gpg.KeyCleanup;
        await gpg.importKey(key.pgp, state => {
          cleanup = state;
        });
        expect(gnupg('--list-secret-keys', '--with-colons')).toContain(key.fingerprint);
        await gpg.deleteImportedKeys(JSON.parse(JSON.stringify(cleanup!)));
        expect(gnupg('--list-secret-keys', '--with-colons')).toContain(other.primary_key_fingerprint);
        expect(gnupg('--list-keys', '--with-colons').includes(key.fingerprint)).toBe(initial !== 'absent');
        expect(gnupg('--list-secret-keys', '--with-colons').includes(key.fingerprint)).toBe(initial === 'secret');
      } finally {
        try {
          await gpg.killAgent();
        } finally {
          process.env.GNUPGHOME = previousHome;
          fs.rmSync(home, {recursive: true, force: true, maxRetries: 3});
        }
      }
    });
  });
});

describe('killAgent', () => {
  it('kills GnuPG agent', async () => {
    await expect(gpg.killAgent()).resolves.toBeUndefined();
  });
});

describe('parseKeygripFromGpgColonsOutput', () => {
  it('returns the keygrip of a given fingerprint from a GPG command output using the option: --with-colons', async () => {
    const outputUsingTestKey = fs.readFileSync(path.join(fixturesDir, 'test-key-gpg-output.txt'), {encoding: 'utf8', flag: 'r'});
    const keygripPrimaryTestKey = parseKeygripFromGpgColonsOutput(outputUsingTestKey, '27571A53B86AF0C799B38BA77D851EB72D73BDA0');
    expect(keygripPrimaryTestKey).toBe('3E2D1142AA59E08E16B7E2C64BA6DDC773B1A627');
    const keygripSubkeyTestKey = parseKeygripFromGpgColonsOutput(outputUsingTestKey, '5A282E1460C0BC419615D34DD523BD50DD70B0BA');
    expect(keygripSubkeyTestKey).toBe('BA83FC8947213477F28ADC019F6564A956456163');

    const outputUsingTestSubkey = fs.readFileSync(path.join(fixturesDir, 'test-subkey-gpg-output.txt'), {encoding: 'utf8', flag: 'r'});
    const keygripPrimaryTestSubkey = parseKeygripFromGpgColonsOutput(outputUsingTestSubkey, '87F257B89CE462100BEC0FFE6071D218380FDCC8');
    expect(keygripPrimaryTestSubkey).toBe('F5C3ABFAAB36B427FD98C4EDD0387E08EA1E8092');
    const keygripSubkeyTestSubkey = parseKeygripFromGpgColonsOutput(outputUsingTestSubkey, 'C17D11ADF199F12A30A0910F1F80449BE0B08CB8');
    expect(keygripSubkeyTestSubkey).toBe('DEE0FC98F441519CA5DE5D79773CB29009695FEB');
  });
});
