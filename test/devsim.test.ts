import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBanners, type BannerInput } from '../src/main/banners.ts';
import type { SiteInfo } from '../src/main/health.ts';
import { SIM_LABELS, applySimulation, labelSimulated, parseSim, simulatedId } from '../src/main/devsim.ts';
import type { SimKind } from '../src/shared/types.ts';

const NOW = new Date(2026, 11, 5, 17, 44).getTime();
const at = (h: number, m: number): number => new Date(2026, 11, 5, h, m).getTime();
const site: SiteInfo = { provider: 'stripchat', rooms: 6, lastOk: at(17, 41), lastFail: null, lastError: null, failStreak: 0, lastKind: null, rateLimitedAt: null };
const healthy = (): BannerInput => ({ now: NOW, online: true, sites: [site], lastFinished: at(17, 41), nextAt: at(17, 56), saveError: null, failedRooms: {} });

test('a healthy app has no banners, and each pretend condition raises its own real banner', () => {
  assert.deepEqual(computeBanners(healthy()), []);
  const expected: Record<SimKind, string> = {
    no_internet: 'no-internet', rate_limited: 'rate:chaturbate', site_down: 'down:chaturbate',
    unexpected_data: 'format:chaturbate', data_folder: 'data-folder',
    key_missing: 'key-missing:livejasmin', key_rejected: 'key-rejected:livejasmin',
  };
  for (const kind of Object.keys(expected) as SimKind[]) {
    const ids = computeBanners(applySimulation(kind, healthy())).map((b) => b.id);
    assert.deepEqual(ids, [expected[kind]], kind);
  }
});

test('pretending leaves the real input untouched, and null changes nothing', () => {
  const real = healthy();
  const before = JSON.stringify(real);
  applySimulation('site_down', real);
  applySimulation('no_internet', real);
  assert.equal(JSON.stringify(real), before);
  assert.equal(applySimulation(null, real), real);
});

test('a pretend site problem replaces that site rather than adding a second entry', () => {
  const withSite: BannerInput = { ...healthy(), sites: [{ ...site, provider: 'chaturbate' }, site] };
  const sim = applySimulation('rate_limited', withSite);
  assert.equal(sim.sites.filter((s) => s.provider === 'chaturbate').length, 1);
  assert.equal(sim.sites.length, 2);
});

test('only known conditions are accepted', () => {
  assert.equal(parseSim('site_down'), 'site_down');
  for (const bad of [null, undefined, '', 'x', 'constructor', '__proto__', 7, {}]) assert.equal(parseSim(bad), null);
});

test('the real banner is labelled "Simulation:" and nothing else changes', () => {
  for (const kind of Object.keys(SIM_LABELS) as SimKind[]) {
    const real = computeBanners(applySimulation(kind, healthy()));
    const shown = labelSimulated(real, kind);
    assert.equal(shown.length, 1, kind);
    assert.equal(shown[0]?.id, simulatedId(kind));
    assert.equal(shown[0]?.text, `Simulation: ${real[0]?.text}`);
    assert.deepEqual(shown[0]?.actions, real[0]?.actions);
  }
  const real = computeBanners(applySimulation('no_internet', healthy()));
  assert.equal(labelSimulated(real, null), real); // not simulating: untouched
});
