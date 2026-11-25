import test from 'node:test';
import assert from 'node:assert/strict';
import { DropOldestQueue } from '../extension/audio/queue.js';

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('runs items one at a time in order', async () => {
  const record = [];
  const queue = new DropOldestQueue(async (item) => {
    record.push(`start ${item}`);
    await new Promise((r) => setTimeout(r, 5));
    record.push(`end ${item}`);
  });
  queue.push(1);
  queue.push(2);
  await queue.onIdle();
  assert.deepEqual(record, ['start 1', 'end 1', 'start 2', 'end 2']);
});

test('drops the oldest pending item beyond maxPending', async () => {
  const gate = deferred();
  const processed = [];
  const dropped = [];
  const queue = new DropOldestQueue(
    async (item) => {
      processed.push(item);
      if (item === 1) await gate.promise;
    },
    { maxPending: 2, onDrop: (item) => dropped.push(item) }
  );
  queue.push(1);
  queue.push(2);
  queue.push(3);
  queue.push(4);
  assert.deepEqual(dropped, [2]);
  gate.resolve();
  await queue.onIdle();
  assert.deepEqual(processed, [1, 3, 4]);
});

test('errors go to onError and processing continues', async () => {
  const errors = [];
  const processed = [];
  const queue = new DropOldestQueue(
    async (item) => {
      processed.push(item);
      if (item === 1) throw new Error('boom');
    },
    { onError: (error) => errors.push(error) }
  );
  queue.push(1);
  queue.push(2);
  await queue.onIdle();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, 'boom');
  assert.ok(processed.includes(2));
});

test('clear drops pending items', async () => {
  const gate = deferred();
  const processed = [];
  const queue = new DropOldestQueue(async (item) => {
    processed.push(item);
    if (item === 1) await gate.promise;
  });
  queue.push(1);
  queue.push(2);
  queue.push(3);
  queue.clear();
  gate.resolve();
  await queue.onIdle();
  assert.deepEqual(processed, [1]);
});
