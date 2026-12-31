import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GM25_CATALOG, resolveGm25Entry } from './gm25Catalog';
import { GM25_PANELS } from './gm25Registry';
import { PUBLIC_CITY_LABELS } from '../components/gm25/public/PublicCitySelect';
import { PAN_INDIA_CITY_CODES } from '../domain/gm25/gm25PublicIntakeContract';

test('35 lazy GM25 panels exactly match the catalog, with 25 role-bound and 10 public entries', () => {
  assert.deepEqual(Object.keys(GM25_PANELS).sort(), GM25_CATALOG.map((entry) => entry.id).sort());
  for (const entry of GM25_CATALOG) {
    assert.equal(typeof GM25_PANELS[entry.id], 'object');
    assert.equal(resolveGm25Entry(entry.id), entry);
    assert.equal(entry.id.split('.')[0], entry.surface.toLowerCase());
  }
  const publicEntries = GM25_CATALOG.filter((entry) => entry.surface === 'PUBLIC');
  assert.equal(publicEntries.length, 10);
  assert.equal(new Set(publicEntries.map((entry) => entry.path)).size, 10);
  assert.ok(publicEntries.every((entry) => !/^\/(?:admin|hq|dev|buyer|worker|agency)(?:\/|$)/.test(entry.path)));
  assert.equal(resolveGm25Entry('public.contact.support'), undefined);
  assert.equal(resolveGm25Entry('worker.scan.nonexistent'), undefined);
});

test('public forms require a server-supported explicit city, not a fake region mapping', () => {
  assert.deepEqual(Object.keys(PUBLIC_CITY_LABELS).sort(), [...PAN_INDIA_CITY_CODES].sort());
});
