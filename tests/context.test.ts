import {afterEach, beforeEach, expect, it, vi} from 'vitest';

import {getInputs} from '../src/context';

beforeEach(() => {
  vi.stubEnv('INPUT_GPG_PRIVATE_KEY', 'test-key');
  for (const name of ['GIT_CONFIG_GLOBAL', 'GIT_USER_SIGNINGKEY', 'GIT_COMMIT_GPGSIGN', 'GIT_TAG_GPGSIGN']) {
    vi.stubEnv(`INPUT_${name}`, 'false');
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(['0', '9', '10', 'full', '3\n4'])('rejects invalid trust_level %j', async level => {
  vi.stubEnv('INPUT_TRUST_LEVEL', level);
  await expect(getInputs()).rejects.toThrow('trust_level must be a single digit from 1 to 5');
});

it.each([undefined, '1', '2', '3', '4', '5'])('accepts trust_level %j', async level => {
  vi.stubEnv('INPUT_TRUST_LEVEL', level);
  expect((await getInputs()).trustLevel).toBe(level ?? '');
});
