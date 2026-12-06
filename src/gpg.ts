import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as core from '@actions/core';
import * as exec from '@actions/exec';

import * as openpgp from './openpgp.js';

export const agentConfig = `default-cache-ttl 21600
max-cache-ttl 31536000
allow-preset-passphrase`;

export interface Version {
  gnupg: string;
  libgcrypt: string;
}

export interface Dirs {
  libdir: string;
  libexecdir: string;
  datadir: string;
  homedir: string;
}

export interface KeyCleanup {
  homedir: string;
  fingerprints: string[];
  keygrips: string[];
}

export const getHome = async (): Promise<string> => {
  let homedir: string;
  if (process.env.GNUPGHOME) {
    homedir = process.env.GNUPGHOME;
  } else if (os.platform() == 'win32' && !process.env.HOME && process.env.USERPROFILE) {
    homedir = path.join(process.env.USERPROFILE, '.gnupg');
  } else if (process.env.HOME) {
    homedir = path.join(process.env.HOME, '.gnupg');
  } else {
    homedir = (await getDirs()).homedir;
  }
  if (homedir.length == 0) {
    throw new Error('Unable to determine GnuPG home directory');
  }
  if (!fs.existsSync(homedir)) {
    fs.mkdirSync(homedir, {recursive: true});
  }
  return homedir;
};

export const getVersion = async (): Promise<Version> => {
  return await exec
    .getExecOutput('gpg', ['--version'], {
      ignoreReturnCode: true,
      silent: true
    })
    .then(res => {
      if (res.stderr.length > 0 && res.exitCode != 0) {
        throw new Error(res.stderr);
      }

      let gnupgVersion = '';
      let libgcryptVersion = '';

      for (const line of res.stdout.replace(/\r/g, '').trim().split(/\n/g)) {
        if (line.startsWith('gpg (GnuPG) ')) {
          gnupgVersion = line.substr('gpg (GnuPG) '.length).trim();
        } else if (line.startsWith('gpg (GnuPG/MacGPG2) ')) {
          gnupgVersion = line.substr('gpg (GnuPG/MacGPG2) '.length).trim();
        } else if (line.startsWith('libgcrypt ')) {
          libgcryptVersion = line.substr('libgcrypt '.length).trim();
        }
      }

      return {
        gnupg: gnupgVersion,
        libgcrypt: libgcryptVersion
      };
    });
};

export const getDirs = async (): Promise<Dirs> => {
  return await exec
    .getExecOutput('gpgconf', ['--list-dirs'], {
      ignoreReturnCode: true,
      silent: true
    })
    .then(res => {
      if (res.stderr.length > 0 && res.exitCode != 0) {
        throw new Error(res.stderr);
      }

      let libdir = '';
      let libexecdir = '';
      let datadir = '';
      let homedir = '';

      for (const line of res.stdout.replace(/\r/g, '').trim().split(/\n/g)) {
        if (line.startsWith('libdir:')) {
          libdir = line.substr('libdir:'.length).replace('%3a', ':').trim();
        } else if (line.startsWith('libexecdir:')) {
          libexecdir = line.substr('libexecdir:'.length).replace('%3a', ':').trim();
        } else if (line.startsWith('datadir:')) {
          datadir = line.substr('datadir:'.length).replace('%3a', ':').trim();
        } else if (line.startsWith('homedir:')) {
          homedir = line.substr('homedir:'.length).replace('%3a', ':').trim();
        }
      }

      return {
        libdir: libdir,
        libexecdir: libexecdir,
        datadir: datadir,
        homedir: homedir
      };
    });
};

export const importKey = async (key: string, saveCleanup?: (cleanup: KeyCleanup) => void): Promise<string> => {
  const input = Buffer.from(key, (await openpgp.isArmored(key)) ? 'utf8' : 'base64');
  if (saveCleanup) {
    saveCleanup(await planCleanup(input));
  }
  const result = await runGpg(['--import', '--batch', '--yes'], input);
  return (result.stderr || result.stdout).trim();
};

export const getKeygrips = async (fingerprint: string): Promise<Array<string>> => {
  return await exec
    .getExecOutput('gpg', ['--batch', '--with-colons', '--with-keygrip', '--list-secret-keys', fingerprint], {
      ignoreReturnCode: true,
      silent: true
    })
    .then(res => {
      const keygrips: Array<string> = [];
      for (const line of res.stdout.replace(/\r/g, '').trim().split(/\n/g)) {
        if (line.startsWith('grp')) {
          keygrips.push(line.replace(/(grp|:)/g, '').trim());
        }
      }
      return keygrips;
    });
};

export const parseKeygripFromGpgColonsOutput = (output: string, fingerprint: string): string => {
  let keygrip = '';
  let fingerPrintFound = false;
  const lines = output.replace(/\r/g, '').trim().split(/\n/g);

  for (const line of lines) {
    if (line.startsWith(`fpr:`) && line.split(':')[9] === fingerprint.toUpperCase()) {
      // We reach the record with the matching fingerprint.
      // The next keygrip record is the keygrip for this fingerprint.
      fingerPrintFound = true;
      continue;
    }

    if (line.startsWith('grp:') && fingerPrintFound) {
      keygrip = line.replace(/(grp|:)/g, '').trim();
      break;
    }
  }

  return keygrip;
};

export const getKeygrip = async (fingerprint: string): Promise<string> => {
  return await exec
    .getExecOutput('gpg', ['--batch', '--with-colons', '--with-keygrip', '--list-secret-keys', fingerprint], {
      ignoreReturnCode: true,
      silent: true
    })
    .then(res => {
      return parseKeygripFromGpgColonsOutput(res.stdout, fingerprint);
    });
};

export const configureAgent = async (homedir: string, config: string): Promise<void> => {
  const gpgAgentConf = path.join(homedir, 'gpg-agent.conf');
  await fs.promises.writeFile(gpgAgentConf, config);
  await gpgConnectAgent('RELOADAGENT');
};

export const presetPassphrase = async (keygrip: string, passphrase: string): Promise<string> => {
  const hexPassphrase: string = Buffer.from(passphrase, 'utf8').toString('hex').toUpperCase();
  core.setSecret(hexPassphrase);
  await gpgConnectAgent(`PRESET_PASSPHRASE ${keygrip} -1 ${hexPassphrase}`);
  return await gpgConnectAgent(`KEYINFO ${keygrip}`);
};

export const setTrustLevel = async (keyID: string, trust: string): Promise<void> => {
  await exec
    .getExecOutput('gpg', ['--batch', '--no-tty', '--command-fd', '0', '--edit-key', keyID], {
      ignoreReturnCode: true,
      silent: true,
      input: Buffer.from(`trust\n${trust}\ny\nquit\n`)
    })
    .then(res => {
      if (res.stderr.length > 0 && res.exitCode != 0) {
        throw new Error(res.stderr);
      }
    });
};

export const deleteImportedKeys = async (cleanup: KeyCleanup): Promise<void> => {
  const errors: string[] = [];
  if (cleanup.keygrips.length) {
    const present = await agentKeygrips().catch(error => {
      errors.push(`Listing keygrips: ${error.message}`);
      return new Set<string>();
    });
    for (const grip of cleanup.keygrips) {
      if (!present.has(grip)) {
        continue;
      }
      try {
        core.info(`Removing private key with keygrip ${grip}`);
        await gpgConnectAgent(`DELETE_KEY --force ${grip}`);
      } catch (error) {
        errors.push(`Removing keygrip ${grip}: ${error.message}`);
      }
    }
  }
  for (const fingerprint of cleanup.fingerprints) {
    try {
      core.info(`Removing public key with fingerprint ${fingerprint}`);
      await runGpg(['--batch', '--yes', '--delete-keys', fingerprint]);
    } catch (error) {
      errors.push(`Removing key ${fingerprint}: ${error.message}`);
    }
  }
  if (errors.length) {
    throw new Error(errors.join('\n'));
  }
};

export const killAgent = async (): Promise<void> => {
  await gpgConnectAgent('KILLAGENT');
};

const gpgConnectAgent = async (command: string): Promise<string> => {
  return await exec
    .getExecOutput('gpg-connect-agent', [], {
      input: Buffer.from(`${command}\n/bye\n`),
      ignoreReturnCode: true,
      silent: true
    })
    .then(res => {
      if (res.exitCode !== 0) {
        throw new Error(res.stderr || `gpg-connect-agent exited with code ${res.exitCode}`);
      }
      for (const line of res.stdout.replace(/\r/g, '').trim().split(/\n/g)) {
        if (line.startsWith('ERR')) {
          throw new Error(line);
        }
      }
      return res.stdout.trim();
    });
};

const agentKeygrips = async (): Promise<Set<string>> => {
  const output = await gpgConnectAgent('KEYINFO --list');
  return new Set(
    output
      .split(/\r?\n/)
      .filter(line => line.startsWith('S KEYINFO '))
      .map(line => line.split(' ')[2])
  );
};

const runGpg = async (args: string[], input?: Buffer) => {
  const result = await exec.getExecOutput('gpg', args, {silent: true, ignoreReturnCode: true, input});
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || `gpg exited with code ${result.exitCode}`);
  }
  return result;
};

const planCleanup = async (input: Buffer): Promise<KeyCleanup> => {
  const {stdout: homedir} = await exec.getExecOutput('gpgconf', ['--list-dirs', 'homedir'], {silent: true});

  // A certificate can already be public while only some of its private keys are in the agent.
  // Snapshot both before import so cleanup can preserve each independently.
  const {stdout: existing} = await runGpg(['--batch', '--with-colons', '--list-keys']);
  const existingFingerprints = new Set(
    existing
      .split(/\r?\n/)
      .filter(line => line.startsWith('fpr:'))
      .map(line => line.split(':')[9])
  );
  const existingGrips = await agentKeygrips();

  const {stdout: incoming} = await runGpg(['--batch', '--with-colons', '--with-keygrip', '--show-keys'], input);
  const fingerprints = new Set<string>();
  const keygrips = new Set<string>();

  // In GnuPG's colon format, the first fpr after pub/sec identifies the whole certificate.
  // Each grp identifies individual key material, including subkeys.
  let awaitingPrimaryFingerprint = false;
  for (const line of incoming.split(/\r?\n/)) {
    const fields = line.split(':');
    const type = fields[0];
    const value = fields[9]; // Fingerprint for fpr records, keygrip for grp records.
    if (type === 'sec' || type === 'pub') {
      awaitingPrimaryFingerprint = true;
    } else if (type === 'fpr') {
      if (awaitingPrimaryFingerprint && !existingFingerprints.has(value)) {
        fingerprints.add(value);
      }
      awaitingPrimaryFingerprint = false;
    } else if (type === 'grp' && !existingGrips.has(value)) {
      keygrips.add(value);
    }
  }

  return {
    homedir: homedir.trimEnd(),
    fingerprints: [...fingerprints],
    keygrips: [...keygrips]
  };
};
