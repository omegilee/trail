import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import './helpers.mjs';

test('테스트의 HOME은 임시 폴더', () => {
  assert.ok(os.homedir().includes('trail-test-home-'), os.homedir());
});
