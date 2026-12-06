import * as core from '@actions/core';

import type {KeyCleanup} from './gpg.js';

export const IsPost = !!process.env['STATE_isPost'];
export const keyCleanup = core.getState('keyCleanup');

export function saveKeyCleanup(cleanup: KeyCleanup) {
  core.saveState('keyCleanup', JSON.stringify(cleanup));
}

if (!IsPost) {
  core.saveState('isPost', 'true');
}
