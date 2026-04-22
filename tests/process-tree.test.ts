import { describe, expect, it } from 'vitest';

import { normalizeLoadAveragePercent, parseProcessListEntry, parseProcessSnapshot, readLoadAverageStats, readProcessTree, readProcessTreeSnapshot, readSystemResourceStats } from '../src/index.js';

const MOCK_PS_TREE_OUTPUT = [
  '  100     1   100 Ss   01:23  2.5 102400 pi --mode json /skill:research-experiment',
  '  200   100   100 S    01:20  5.0 204800 node /tmp/experiment.js',
  '  300   200   100 R    00:05  10.0 51200 python3 compute.py',
  '  400     1   400 S    12:00  1.0 30720 /usr/sbin/something',
].join('\n');

describe('parseProcessSnapshot', () => {
  it('parses ps output rows into structured values', () => {
    expect(parseProcessSnapshot('38195 1 38195 Ss 19:35 0.1 221680 bash -lc node server.js')).toEqual({
      pid: 38195,
      ppid: 1,
      pgid: 38195,
      stat: 'Ss',
      etime: '19:35',
      cpuPct: 0.1,
      rssKb: 221680,
      rssMb: 221680 / 1024,
      command: 'bash -lc node server.js',
    });
  });
});

describe('parseProcessListEntry', () => {
  it('parses pid and parent pid entries', () => {
    expect(parseProcessListEntry('47557 1 pi --mode json /skill:research-experiment')).toEqual({
      pid: 47557,
      ppid: 1,
      command: 'pi --mode json /skill:research-experiment',
    });
  });
});

describe('readProcessTreeSnapshot', () => {
  it('aggregates CPU and memory from subprocess trees', () => {
    const treeSnap = readProcessTreeSnapshot(100, () => MOCK_PS_TREE_OUTPUT);

    expect(treeSnap).toBeTruthy();
    expect(treeSnap?.pid).toBe(100);
    expect(treeSnap?.cpuPct).toBe(2.5);
    expect(treeSnap?.rssKb).toBe(102400);
    expect(treeSnap?.treeCpuPct).toBe(17.5);
    expect(treeSnap?.treeRssKb).toBe(102400 + 204800 + 51200);
    expect(treeSnap?.treeRssMb).toBe(Math.round((((102400 + 204800 + 51200) / 1024) * 10)) / 10);
    expect(treeSnap?.childCount).toBe(2);
    expect(treeSnap?.processTree.map((node) => ({ pid: node.pid, depth: node.depth }))).toEqual([
      { pid: 100, depth: 0 },
      { pid: 200, depth: 1 },
      { pid: 300, depth: 2 },
    ]);
  });

  it('returns null for missing pids and handles lone processes', () => {
    expect(readProcessTreeSnapshot(999, () => MOCK_PS_TREE_OUTPUT)).toBeNull();

    const loneSnap = readProcessTreeSnapshot(400, () => MOCK_PS_TREE_OUTPUT);
    expect(loneSnap).toBeTruthy();
    expect(loneSnap?.treeCpuPct).toBe(1.0);
    expect(loneSnap?.treeRssKb).toBe(30720);
    expect(loneSnap?.childCount).toBe(0);
  });
});

describe('readProcessTree', () => {
  it('returns a depth-ordered process tree rooted at the requested pid', () => {
    const tree = readProcessTree(100, () => MOCK_PS_TREE_OUTPUT);

    expect(tree.map((node) => ({
      pid: node.pid,
      ppid: node.ppid,
      depth: node.depth,
      command: node.command,
    }))).toEqual([
      { pid: 100, ppid: 1, depth: 0, command: 'pi --mode json /skill:research-experiment' },
      { pid: 200, ppid: 100, depth: 1, command: 'node /tmp/experiment.js' },
      { pid: 300, ppid: 200, depth: 2, command: 'python3 compute.py' },
    ]);
  });
});

describe('readSystemResourceStats', () => {
  it('returns CPU and memory stats with null GPU values when nvidia-smi is unavailable', () => {
    const sysStats = readSystemResourceStats(() => '');

    expect(typeof sysStats.cpuPct).toBe('number');
    expect(typeof sysStats.cpuCount).toBe('number');
    expect(typeof sysStats.loadAvg1m).toBe('number');
    expect(typeof sysStats.loadAvg5m).toBe('number');
    expect(typeof sysStats.loadAvg15m).toBe('number');
    expect(typeof sysStats.normalizedLoad1mPct).toBe('number');
    expect(typeof sysStats.memoryUsedMb).toBe('number');
    expect(typeof sysStats.memoryTotalMb).toBe('number');
    expect(typeof sysStats.memoryPct).toBe('number');
    expect(sysStats.gpuPct).toBeNull();
    expect(sysStats.gpuMemoryPct).toBeNull();
  });

  it('reads GPU stats when nvidia-smi data is available', () => {
    const sysStats = readSystemResourceStats((command: string) => {
      if (command.includes('nvidia-smi')) return '85, 42\n';
      return '';
    });

    expect(sysStats.gpuPct).toBe(85);
    expect(sysStats.gpuMemoryPct).toBe(42);
  });
});

describe('load average helpers', () => {
  it('normalizes load averages by CPU count', () => {
    expect(normalizeLoadAveragePercent(4, 8)).toBe(50);
    expect(normalizeLoadAveragePercent(1.5, 8)).toBe(18.8);
    expect(normalizeLoadAveragePercent(4, 0)).toBe(0);
  });

  it('reads raw and normalized load averages', () => {
    const stats = readLoadAverageStats([4, 2, 1], [{}, {}, {}, {}] as unknown as NodeJS.CpuInfo[]);

    expect(stats).toEqual({
      cpuCount: 4,
      loadAvg1m: 4,
      loadAvg5m: 2,
      loadAvg15m: 1,
      normalizedLoad1mPct: 100,
      normalizedLoad5mPct: 50,
      normalizedLoad15mPct: 25,
      cpuPct: 100,
    });
  });

  it('keeps Windows-style zero load averages safe', () => {
    const stats = readLoadAverageStats([0, 0, 0], [{}, {}] as unknown as NodeJS.CpuInfo[]);

    expect(stats.normalizedLoad1mPct).toBe(0);
    expect(stats.normalizedLoad5mPct).toBe(0);
    expect(stats.normalizedLoad15mPct).toBe(0);
  });
});
