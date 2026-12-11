import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETTING_CHOICES, SETTING_LIMITS, type Settings } from '../src/shared/types.ts';

const keys = Object.keys(SETTING_CHOICES) as (keyof typeof SETTING_CHOICES)[];

test('every dropdown list sits inside the limits, is sorted, has no repeats and holds the default', () => {
  for (const key of keys) {
    const list: readonly number[] = SETTING_CHOICES[key];
    const lim = SETTING_LIMITS[key as keyof Settings];
    assert.ok(list.length >= 2, `${key} offers a choice`);
    assert.deepEqual([...list], [...new Set(list)].sort((a, b) => a - b), `${key} sorted, no repeats`);
    assert.ok(list.every((n) => n >= lim.min && n <= lim.max), `${key} within limits`);
    assert.ok(list.includes(lim.default), `${key} holds its default ${lim.default}`);
  }
});

test('refresh minutes never offers less than 5, so sites are not pushed', () => {
  assert.equal(Math.min(...SETTING_CHOICES.refreshMinutes), 5);
});
