// Tables, open tabs, transfer, split and merge. Pure functions: they return new objects,
// they never change the input. Line and tab records follow the same shape as in sync.
import { PosError, allocate } from './money.js';

export function openTabs(tabs) {
  return tabs.filter((t) => !t.deleted && t.status === 'open');
}

// tableId -> [open tabs on that table]. More than one entry means a conflict to resolve.
export function openTabsByTable(tabs) {
  const map = new Map();
  for (const t of openTabs(tabs)) {
    if (!t.table_id) continue;
    if (!map.has(t.table_id)) map.set(t.table_id, []);
    map.get(t.table_id).push(t);
  }
  return map;
}

export function tabLines(lines, tabId) {
  return lines.filter((l) => !l.deleted && l.tab_id === tabId);
}

// Move a tab to another table. The target must exist and must not have an open tab.
export function transferTab(tab, toTableId, { tables, tabs, now }) {
  if (tab.status !== 'open') throw new PosError('tab_not_open');
  if (tab.table_id === toTableId) throw new PosError('same_table');
  if (!tables.some((t) => t.id === toTableId && !t.deleted)) throw new PosError('no_table');
  if (openTabs(tabs).some((t) => t.id !== tab.id && t.table_id === toTableId)) throw new PosError('table_busy');
  return { ...tab, table_id: toTableId, updated_at: now };
}

// Give the tab to another waiter. Nothing else changes.
export function transferWaiter(tab, staffId, { now }) {
  if (tab.status !== 'open') throw new PosError('tab_not_open');
  if (!staffId) throw new PosError('no_staff');
  return { ...tab, waiter_id: staffId, updated_at: now };
}

// Move some lines of a tab to another tab. Returns the moved lines only.
export function moveLines(lines, lineIds, toTabId, { now }) {
  const want = new Set(lineIds);
  const found = lines.filter((l) => want.has(l.id) && !l.deleted);
  if (found.length !== want.size) throw new PosError('line_not_found');
  return found.map((l) => ({ ...l, tab_id: toTabId, updated_at: now }));
}

// Split one bill into several bills. groups is an array of arrays of line ids.
// Every open line must be in exactly one group. Returns the totals check per group.
export function checkSplitGroups(lines, groups) {
  const ids = lines.filter((l) => !l.deleted).map((l) => l.id);
  const seen = new Map();
  for (const g of groups) {
    if (!Array.isArray(g) || g.length === 0) throw new PosError('empty_group');
    for (const id of g) {
      if (seen.has(id)) throw new PosError('line_in_two_groups', { id });
      seen.set(id, true);
    }
  }
  for (const id of ids) if (!seen.has(id)) throw new PosError('line_not_assigned', { id });
  if (seen.size !== ids.length) throw new PosError('unknown_line');
  return groups.map((g) => ({ line_ids: g }));
}

// Split an amount into n shares that add up exactly (the extra piasters go to the first shares).
export function splitEqually(total, n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 50) throw new PosError('bad_share_count');
  return allocate(total, Array(n).fill(1));
}

// Merge the open lines of `source` into `target`. The source tab is closed as merged.
export function mergeTabs(target, source, sourceLines, { now }) {
  if (target.id === source.id) throw new PosError('same_tab');
  if (target.status !== 'open' || source.status !== 'open') throw new PosError('tab_not_open');
  const moved = sourceLines.filter((l) => !l.deleted && l.tab_id === source.id)
    .map((l) => ({ ...l, tab_id: target.id, updated_at: now }));
  return {
    moved_lines: moved,
    source: { ...source, status: 'merged', merged_into: target.id, updated_at: now },
  };
}

export function tableStatus(tables, tabs) {
  const byTable = openTabsByTable(tabs);
  return tables.filter((t) => !t.deleted).map((t) => ({
    table: t,
    tabs: byTable.get(t.id) || [],
    state: (byTable.get(t.id) || []).length === 0 ? 'free' : (byTable.get(t.id).length > 1 ? 'conflict' : 'busy'),
  }));
}
