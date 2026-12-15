import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createSignInLimiter, ipBucket, type SignInKeys, type SignInLimiter } from './signInLimiter.js';

const keys = (over: Partial<SignInKeys> = {}): SignInKeys => ({
  ip: '203.0.113.1',
  account: 'phil@example.com',
  publicHost: true,
  ...over,
});

/** Seconds to wait for these keys, without leaving a count behind. */
function waitFor(limiter: SignInLimiter, k: SignInKeys): number {
  const seconds = limiter.attempt(k);
  if (seconds === 0) limiter.settle(k, 'not-counted');
  return seconds;
}

function fail(limiter: SignInLimiter, k: SignInKeys): void {
  assert.equal(limiter.attempt(k), 0, 'try allowed');
  limiter.settle(k, 'failure');
}

test('the IP limit holds until the window from the first failure ends', () => {
  let now = 0;
  const limiter = createSignInLimiter({ perIp: 3, perAccount: 100, windowMs: 60_000 }, () => now);
  for (let i = 0; i < 3; i += 1) fail(limiter, keys({ account: `a${i}` }));
  assert.equal(waitFor(limiter, keys({ account: 'fresh' })), 60);
  now = 59_500;
  assert.equal(waitFor(limiter, keys()), 1);
  now = 60_000;
  assert.equal(waitFor(limiter, keys()), 0);
});

test('tries started at once are counted before they settle, so no more than the limit go ahead', () => {
  const limiter = createSignInLimiter({ perIp: 3, perAccount: 100, windowMs: 60_000 }, () => 0);
  const started = Array.from({ length: 10 }, (_, i) => limiter.attempt(keys({ account: `a${i}` })));
  assert.deepEqual(started.filter((s) => s === 0).length, 3);
});

test('a try that is not a failure takes its count back', () => {
  const limiter = createSignInLimiter({ perIp: 2, perAccount: 2, windowMs: 60_000 }, () => 0);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(limiter.attempt(keys()), 0);
    limiter.settle(keys(), 'not-counted');
  }
  assert.equal(waitFor(limiter, keys()), 0);
});

test('the account limit is case-blind and kept apart for the public host and other hosts', () => {
  const limiter = createSignInLimiter({ perIp: 100, perAccount: 2, windowMs: 60_000 }, () => 0);
  fail(limiter, keys({ ip: '1.1.1.1', account: 'Phil@Example.com' }));
  fail(limiter, keys({ ip: '2.2.2.2', account: 'phil@example.com ' }));
  assert.ok(waitFor(limiter, keys({ ip: '3.3.3.3' })) > 0);
  assert.equal(waitFor(limiter, keys({ ip: '3.3.3.3', publicHost: false })), 0);
});

test('success clears the account counter but not the IP counter', () => {
  const limiter = createSignInLimiter({ perIp: 2, perAccount: 2, windowMs: 60_000 }, () => 0);
  const victim = (ip: string) => keys({ ip, account: 'victim' });
  fail(limiter, victim('1.1.1.1'));
  // A sign-in from elsewhere clears the account's one failure and leaves no IP count.
  assert.equal(limiter.attempt(victim('2.2.2.2')), 0);
  limiter.settle(victim('2.2.2.2'), 'success');
  fail(limiter, victim('3.3.3.3'));
  assert.equal(waitFor(limiter, victim('4.4.4.4')), 0, 'one account failure after the reset, not two');
  // The sign-in's own try left no count on its IP.
  fail(limiter, keys({ ip: '2.2.2.2', account: 'a' }));
  assert.equal(waitFor(limiter, keys({ ip: '2.2.2.2', account: 'b' })), 0);
  // The first IP still holds its failure: one more and it is held.
  fail(limiter, keys({ ip: '1.1.1.1', account: 'other' }));
  assert.ok(waitFor(limiter, keys({ ip: '1.1.1.1', account: 'third' })) > 0);
});

test('IPv6 clients share a key per /64; IPv4-mapped addresses count as IPv4', () => {
  assert.equal(ipBucket('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(ipBucket('2001:db8:1:2:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64');
  assert.equal(ipBucket('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipBucket('::1'), '0:0:0:0::/64');
  assert.equal(ipBucket('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(ipBucket('203.0.113.5'), '203.0.113.5');

  const limiter = createSignInLimiter({ perIp: 2, perAccount: 100, windowMs: 60_000 }, () => 0);
  fail(limiter, keys({ ip: '2001:db8:1:2::a', account: 'x' }));
  fail(limiter, keys({ ip: '2001:db8:1:2::b', account: 'y' }));
  assert.ok(waitFor(limiter, keys({ ip: '2001:db8:1:2::c', account: 'z' })) > 0);
  assert.equal(waitFor(limiter, keys({ ip: '2001:db8:1:3::c', account: 'z' })), 0);
});

test('keys past the cap are dropped oldest first, so memory stays bounded', () => {
  const limiter = createSignInLimiter({ perIp: 1, perAccount: 100, windowMs: 60_000, maxKeys: 4 }, () => 0);
  // Each failure adds two keys (IP and account).
  fail(limiter, keys({ ip: '10.0.0.1', account: 'x1' }));
  fail(limiter, keys({ ip: '10.0.0.2', account: 'x2' }));
  fail(limiter, keys({ ip: '10.0.0.3', account: 'x3' }));
  assert.equal(waitFor(limiter, keys({ ip: '10.0.0.1', account: 'z' })), 0);
  assert.ok(waitFor(limiter, keys({ ip: '10.0.0.3', account: 'z' })) > 0);
});
