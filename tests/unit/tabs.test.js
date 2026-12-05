import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transferTab, transferWaiter, moveLines, checkSplitGroups, splitEqually, mergeTabs, tableStatus, openTabsByTable } from '../../public/js/core/tabs.js';

const tables = [{ id: 't1' }, { id: 't2' }, { id: 't3' }];
const tabs = [
  { id: 'k1', table_id: 't1', status: 'open', waiter_id: 'w1' },
  { id: 'k2', table_id: 't2', status: 'open', waiter_id: 'w2' },
];
const lines = [
  { id: 'l1', tab_id: 'k1', qty: 1, total: 1000 },
  { id: 'l2', tab_id: 'k1', qty: 2, total: 2500 },
  { id: 'l3', tab_id: 'k2', qty: 1, total: 700 },
];

test('transfer moves a tab to a free table', () => {
  const moved = transferTab(tabs[0], 't3', { tables, tabs, now: 5 });
  assert.equal(moved.table_id, 't3');
  assert.equal(moved.updated_at, 5);
  assert.equal(tabs[0].table_id, 't1', 'input is not changed');
});

test('transfer refuses a busy table, the same table and an unknown table', () => {
  assert.throws(() => transferTab(tabs[0], 't2', { tables, tabs, now: 5 }), { code: 'table_busy' });
  assert.throws(() => transferTab(tabs[0], 't1', { tables, tabs, now: 5 }), { code: 'same_table' });
  assert.throws(() => transferTab(tabs[0], 'nope', { tables, tabs, now: 5 }), { code: 'no_table' });
});

test('transfer to a waiter and moving lines to another tab', () => {
  assert.equal(transferWaiter(tabs[0], 'w9', { now: 3 }).waiter_id, 'w9');
  assert.throws(() => transferWaiter(tabs[0], '', { now: 3 }), { code: 'no_staff' });
  const moved = moveLines(lines, ['l2'], 'k2', { now: 4 });
  assert.equal(moved.length, 1);
  assert.equal(moved[0].tab_id, 'k2');
  assert.throws(() => moveLines(lines, ['l1', 'zz'], 'k2', { now: 4 }), { code: 'line_not_found' });
});

test('split groups must cover every open line exactly once', () => {
  assert.equal(checkSplitGroups(lines, [['l1'], ['l2', 'l3']]).length, 2);
  assert.throws(() => checkSplitGroups(lines, [['l1'], ['l1', 'l2', 'l3']]), { code: 'line_in_two_groups' });
  assert.throws(() => checkSplitGroups(lines, [['l1'], ['l2']]), { code: 'line_not_assigned' });
  assert.throws(() => checkSplitGroups(lines, [['l1'], [], ['l2', 'l3']]), { code: 'empty_group' });
  assert.throws(() => checkSplitGroups(lines, [['l1', 'l2', 'l3', 'ghost']]), { code: 'unknown_line' });
});

test('split equally adds up exactly', () => {
  assert.deepEqual(splitEqually(10001, 3), [3334, 3334, 3333]);
  assert.equal(splitEqually(12345, 7).reduce((a, b) => a + b, 0), 12345);
  assert.throws(() => splitEqually(100, 0), { code: 'bad_share_count' });
  assert.throws(() => splitEqually(100, 51), { code: 'bad_share_count' });
});

test('merge moves open lines to the target and closes the source', () => {
  const r = mergeTabs(tabs[0], tabs[1], lines, { now: 9 });
  assert.deepEqual(r.moved_lines.map((l) => l.id), ['l3']);
  assert.equal(r.moved_lines[0].tab_id, 'k1');
  assert.equal(r.source.status, 'merged');
  assert.equal(r.source.merged_into, 'k1');
  assert.throws(() => mergeTabs(tabs[0], tabs[0], lines, { now: 9 }), { code: 'same_tab' });
});

test('table status shows free, busy and conflict (two open tabs on one table)', () => {
  const st = tableStatus(tables, tabs);
  assert.deepEqual(st.map((s) => s.state), ['busy', 'busy', 'free']);
  const clash = tableStatus(tables, [...tabs, { id: 'k3', table_id: 't1', status: 'open' }]);
  assert.equal(clash[0].state, 'conflict');
  assert.equal(openTabsByTable(tabs).size, 2);
});
