import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthRange, zonedTimeToUtc, elapsedFraction, dateStringToNoonIso } from '../src/dates.js';

const TZ = 'America/Chicago';

test('month range in Chicago winter starts at 06:00 UTC', () => {
  const r = monthRange(new Date('2026-12-15T20:00:00Z'), TZ);
  assert.equal(r.label, 'December 2026');
  assert.equal(r.start.toISOString(), '2026-12-01T06:00:00.000Z');
  assert.equal(r.end.toISOString(), '2027-01-01T05:59:59.999Z');
  assert.equal(r.daysInMonth, 31);
});

test('late on the last night of the month in Chicago is still that month', () => {
  // 2026-12-01T03:00Z is Nov 30, 9pm in Chicago
  const r = monthRange(new Date('2026-12-01T03:00:00Z'), TZ);
  assert.equal(r.label, 'November 2026');
});

test('last month wraps the year', () => {
  const r = monthRange(new Date('2027-01-10T18:00:00Z'), TZ, 1);
  assert.equal(r.label, 'December 2026');
});

test('DST month: March 2027 ends on CDT offset', () => {
  const r = monthRange(new Date('2027-03-20T18:00:00Z'), TZ);
  assert.equal(r.start.toISOString(), '2027-03-01T06:00:00.000Z'); // CST
  assert.equal(r.end.toISOString(), '2027-04-01T04:59:59.999Z'); // CDT
});

test('zonedTimeToUtc for summer time', () => {
  assert.equal(zonedTimeToUtc(2026, 7, 4, 12, 0, 0, TZ).toISOString(), '2026-07-04T17:00:00.000Z');
});

test('elapsed fraction clamps', () => {
  const r = monthRange(new Date('2026-12-15T20:00:00Z'), TZ);
  assert.equal(elapsedFraction(r, new Date('2026-11-01T00:00:00Z')), 0);
  assert.equal(elapsedFraction(r, new Date('2027-02-01T00:00:00Z')), 1);
  const mid = elapsedFraction(r, new Date('2026-12-16T18:00:00Z'));
  assert.ok(Math.abs(mid - 15.5 / 31) < 0.001, String(mid));
});

test('datepicker string becomes noon local', () => {
  assert.equal(dateStringToNoonIso('2026-12-24', TZ), '2026-12-24T18:00:00.000Z');
  assert.equal(dateStringToNoonIso(null, TZ), null);
});
