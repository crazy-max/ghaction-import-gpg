import {expect, it, vi} from 'vitest';
import * as core from '@actions/core';
import * as exec from '@actions/exec';

import {getInputs} from '../src/context';
import {presetPassphrase} from '../src/gpg';

vi.mock('@actions/core', {spy: true});
vi.mock('@actions/exec', {spy: true});

it('masks private key and nonempty passphrase inputs', async () => {
  const key = 'synthetic\nkey';
  vi.stubEnv('INPUT_GPG_PRIVATE_KEY', key);
  vi.stubEnv('INPUT_PASSPHRASE', '');
  vi.mocked(core.getBooleanInput).mockReturnValue(false);
  const mask = vi.mocked(core.setSecret).mockImplementation(() => {});
  try {
    await getInputs();
    expect(mask.mock.calls).toEqual([[key]]);
    vi.stubEnv('INPUT_PASSPHRASE', 'synthetic passphrase');
    mask.mockClear();
    await getInputs();
    expect(mask.mock.calls).toEqual([[key], ['synthetic passphrase']]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('masks the encoded passphrase before sending it over agent stdin', async () => {
  const mask = vi
    .mocked(core.setSecret)
    .mockClear()
    .mockImplementation(() => {});
  const run = vi.mocked(exec.getExecOutput).mockResolvedValue({exitCode: 0, stdout: 'OK', stderr: ''});
  await presetPassphrase('ABC', 'p@ssJ');
  expect(mask).toHaveBeenCalledWith('704073734A');
  expect(mask).toHaveBeenCalledBefore(run);
  expect(run).toHaveBeenNthCalledWith(1, 'gpg-connect-agent', [], expect.objectContaining({input: Buffer.from('PRESET_PASSPHRASE ABC -1 704073734A\n/bye\n')}));
});
