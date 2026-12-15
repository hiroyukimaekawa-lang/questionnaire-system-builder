import test from 'node:test';import assert from 'node:assert/strict';import {recoverySessionFromHash} from '../lib/auth/recovery';
test('recovery hashからsession tokenを抽出する',()=>{assert.deepEqual(recoverySessionFromHash('#access_token=a&refresh_token=b&type=recovery'),{access_token:'a',refresh_token:'b'})});
test('recovery以外や不足tokenは受け付けない',()=>{assert.equal(recoverySessionFromHash('#access_token=a&refresh_token=b&type=invite'),null);assert.equal(recoverySessionFromHash('#access_token=a&type=recovery'),null);assert.equal(recoverySessionFromHash(''),null)});
