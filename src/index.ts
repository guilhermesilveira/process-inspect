import { execSync, spawnSync } from 'node:child_process';
import * as os from 'node:os';

export interface SystemResourceStats {
  cpuPct: number;
  memoryUsedMb: number;
  memoryTotalMb: number;
  memoryPct: number;
  gpuPct: number | null;
  gpuMemoryPct: number | null;
  cpuCount: number;
  loadAvg1m: number;
  loadAvg5m: number;
  loadAvg15m: number;
  normalizedLoad1mPct: number;
  normalizedLoad5mPct: number;
  normalizedLoad15mPct: number;
}

export interface ProcessSnapshot {
  pid: number;
  ppid: number;
  pgid: number;
  stat: string;
  etime: string;
  cpuPct: number;
  rssKb: number;
  rssMb: number;
  command: string;
}

export interface ProcessTreeEntry extends ProcessSnapshot {
  depth: number;
}

export interface ProcessListEntry {
  pid: number;
  ppid: number;
  command: string;
}

export interface ProcessTreeSnapshot extends ProcessSnapshot {
  treeCpuPct: number;
  treeRssKb: number;
  treeRssMb: number;
  childCount: number;
  processTree: ProcessTreeEntry[];
}

export type StringCommandRunner = (command: string) => string;
export type NullableStringCommandRunner = (command: string) => string | null;

function sanitizeLoadAverage(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return numeric;
}

export function normalizeLoadAveragePercent(loadAverage: number, cpuCount: number): number {
  if (!Number.isFinite(loadAverage) || !Number.isFinite(cpuCount) || cpuCount <= 0) return 0;
  return Math.round(((loadAverage / cpuCount) * 100) * 10) / 10;
}

export function readLoadAverageStats(
  loadavg: [number, number, number] | readonly number[] = os.loadavg(),
  cpus: readonly os.CpuInfo[] = os.cpus(),
): Pick<SystemResourceStats, 'cpuCount' | 'loadAvg1m' | 'loadAvg5m' | 'loadAvg15m' | 'normalizedLoad1mPct' | 'normalizedLoad5mPct' | 'normalizedLoad15mPct' | 'cpuPct'> {
  const [rawLoadAvg1m = 0, rawLoadAvg5m = 0, rawLoadAvg15m = 0] = Array.isArray(loadavg) ? loadavg : [0, 0, 0];
  const cpuCount = Array.isArray(cpus) && cpus.length > 0 ? cpus.length : 1;
  const loadAvg1m = sanitizeLoadAverage(rawLoadAvg1m);
  const loadAvg5m = sanitizeLoadAverage(rawLoadAvg5m);
  const loadAvg15m = sanitizeLoadAverage(rawLoadAvg15m);
  const normalizedLoad1mPct = normalizeLoadAveragePercent(loadAvg1m, cpuCount);
  const normalizedLoad5mPct = normalizeLoadAveragePercent(loadAvg5m, cpuCount);
  const normalizedLoad15mPct = normalizeLoadAveragePercent(loadAvg15m, cpuCount);

  return {
    cpuCount,
    loadAvg1m,
    loadAvg5m,
    loadAvg15m,
    normalizedLoad1mPct,
    normalizedLoad5mPct,
    normalizedLoad15mPct,
    cpuPct: normalizedLoad1mPct,
  };
}

function psCommand(command: string): string | null {
  const args = command.split(' ');
  const result = spawnSync(args[0], args.slice(1), { encoding: 'utf-8' });
  return result.status === 0 ? String(result.stdout || '') : null;
}

export function parseMacOsAvailableMemoryBytes(vmStatOutput: string): number | null {
  const text = String(vmStatOutput || '');
  if (!text.trim()) return null;

  const pageSizeMatch = /page size of\s+(\d+)\s+bytes/i.exec(text);
  const pageSize = pageSizeMatch ? parseInt(pageSizeMatch[1], 10) : 4096;
  if (!Number.isFinite(pageSize) || pageSize <= 0) return null;

  let availablePages = 0;
  let foundBucket = false;
  for (const bucket of ['Pages free', 'Pages inactive', 'Pages speculative']) {
    const escapedBucket = bucket.replaceAll(' ', '\\s+');
    const match = new RegExp(`${escapedBucket}:\\s+(\\d+)\\.`, 'i').exec(text);
    if (!match) continue;

    const pages = parseInt(match[1], 10);
    if (!Number.isFinite(pages) || pages < 0) continue;
    availablePages += pages;
    foundBucket = true;
  }

  return foundBucket ? availablePages * pageSize : null;
}

export function readAvailableMemoryBytes(
  runCommand: StringCommandRunner = (command) => execSync(command, { encoding: 'utf-8' as const }),
  platform: NodeJS.Platform = process.platform,
  fallbackFreeMem: number = os.freemem(),
): number {
  if (platform !== 'darwin') return fallbackFreeMem;

  try {
    const availableMem = parseMacOsAvailableMemoryBytes(runCommand('vm_stat'));
    if (typeof availableMem === 'number' && Number.isFinite(availableMem) && availableMem >= 0) {
      return availableMem;
    }
  } catch {
    // Fall back to os.freemem() when vm_stat is unavailable or unparsable.
  }

  return fallbackFreeMem;
}

export function readSystemResourceStats(
  runCommand: StringCommandRunner = (command) => execSync(command, { encoding: 'utf-8' as const }),
): SystemResourceStats {
  const loadStats = readLoadAverageStats();

  const totalMem = os.totalmem();
  const freeMem = readAvailableMemoryBytes(runCommand);
  const usedMem = totalMem - freeMem;
  const memoryTotalMb = Math.round(totalMem / (1024 * 1024));
  const memoryUsedMb = Math.round(usedMem / (1024 * 1024));
  const memoryPct = memoryTotalMb > 0 ? Math.round((memoryUsedMb / memoryTotalMb) * 1000) / 10 : 0;

  let gpuPct: number | null = null;
  let gpuMemoryPct: number | null = null;
  try {
    const gpuOut = runCommand('nvidia-smi --query-gpu=utilization.gpu,utilization.memory --format=csv,noheader,nounits 2>/dev/null');
    const gpuMatch = /^(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/.exec(String(gpuOut || '').trim());
    if (gpuMatch) {
      gpuPct = parseFloat(gpuMatch[1]);
      gpuMemoryPct = parseFloat(gpuMatch[2]);
      if (!Number.isFinite(gpuPct)) gpuPct = null;
      if (!Number.isFinite(gpuMemoryPct)) gpuMemoryPct = null;
    }
  } catch {
    // no GPU or nvidia-smi not available
  }

  return {
    ...loadStats,
    memoryUsedMb,
    memoryTotalMb,
    memoryPct,
    gpuPct,
    gpuMemoryPct,
  };
}

export function parseProcessSnapshot(line: string): ProcessSnapshot | null {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([0-9]+(?:\.[0-9]+)?)\s+(\d+)\s*(.*)$/.exec(trimmed);
  if (!match) return null;

  const pid = parseInt(match[1], 10);
  const ppid = parseInt(match[2], 10);
  const pgid = parseInt(match[3], 10);
  const cpuPct = parseFloat(match[6]);
  const rssKb = parseInt(match[7], 10);

  if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(pgid) || !Number.isFinite(cpuPct) || !Number.isFinite(rssKb)) {
    return null;
  }

  return {
    pid,
    ppid,
    pgid,
    stat: match[4],
    etime: match[5],
    cpuPct,
    rssKb,
    rssMb: rssKb / 1024,
    command: String(match[8] || '').trim(),
  };
}

export function readProcessSnapshot(
  pid: number,
  runCommand: NullableStringCommandRunner = psCommand,
): ProcessSnapshot | null {
  const wantedPid = parseInt(String(pid || ''), 10);
  if (!Number.isFinite(wantedPid) || wantedPid <= 0) return null;

  const out = runCommand(`ps -p ${wantedPid} -o pid=,ppid=,pgid=,stat=,etime=,pcpu=,rss=,command=`);
  if (out === null) return null;
  return parseProcessSnapshot(out.trim());
}

export function parseProcessListEntry(line: string): ProcessListEntry | null {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  const match = /^(\d+)\s+(\d+)\s*(.*)$/.exec(trimmed);
  if (!match) return null;

  const pid = parseInt(match[1], 10);
  const ppid = parseInt(match[2], 10);
  if (!Number.isFinite(pid) || pid <= 0 || !Number.isFinite(ppid) || ppid < 0) return null;

  return {
    pid,
    ppid,
    command: String(match[3] || '').trim(),
  };
}

function buildProcessTreeEntries(rootPid: number, all: ProcessSnapshot[]): ProcessTreeEntry[] {
  const childrenByParent = new Map<number, ProcessSnapshot[]>();
  for (const snapshot of all) {
    const siblings = childrenByParent.get(snapshot.ppid) || [];
    siblings.push(snapshot);
    childrenByParent.set(snapshot.ppid, siblings);
  }
  for (const siblings of childrenByParent.values()) siblings.sort((left, right) => left.pid - right.pid);

  const root = all.find((snapshot) => snapshot.pid === rootPid);
  if (!root) return [];

  const ordered: ProcessTreeEntry[] = [];
  const visited = new Set<number>();

  const visit = (snapshot: ProcessSnapshot, depth: number) => {
    if (visited.has(snapshot.pid)) return;
    visited.add(snapshot.pid);
    ordered.push({ ...snapshot, depth });
    for (const child of childrenByParent.get(snapshot.pid) || []) visit(child, depth + 1);
  };

  visit(root, 0);
  return ordered;
}

export function readProcessTree(
  pid: number,
  runCommand: NullableStringCommandRunner = psCommand,
): ProcessTreeEntry[] {
  const wantedPid = parseInt(String(pid || ''), 10);
  if (!Number.isFinite(wantedPid) || wantedPid <= 0) return [];

  const out = runCommand('ps -axo pid=,ppid=,pgid=,stat=,etime=,pcpu=,rss=,command=');
  if (out === null) return [];

  const all: ProcessSnapshot[] = out.split('\n').map(parseProcessSnapshot).filter((snapshot): snapshot is ProcessSnapshot => !!snapshot);
  return buildProcessTreeEntries(wantedPid, all);
}

export function readProcessTreeSnapshot(
  pid: number,
  runCommand: NullableStringCommandRunner = psCommand,
): ProcessTreeSnapshot | null {
  const wantedPid = parseInt(String(pid || ''), 10);
  if (!Number.isFinite(wantedPid) || wantedPid <= 0) return null;

  const out = runCommand('ps -axo pid=,ppid=,pgid=,stat=,etime=,pcpu=,rss=,command=');
  if (out === null) return null;

  const all: ProcessSnapshot[] = out.split('\n').map(parseProcessSnapshot).filter((snapshot): snapshot is ProcessSnapshot => !!snapshot);
  const processTree = buildProcessTreeEntries(wantedPid, all);
  const root = processTree[0];
  if (!root) return null;

  let treeCpuPct = 0;
  let treeRssKb = 0;
  for (const snapshot of processTree) {
    treeCpuPct += snapshot.cpuPct;
    treeRssKb += snapshot.rssKb;
  }

  return {
    ...root,
    treeCpuPct: Math.round(treeCpuPct * 10) / 10,
    treeRssKb,
    treeRssMb: Math.round((treeRssKb / 1024) * 10) / 10,
    childCount: Math.max(0, processTree.length - 1),
    processTree,
  };
}
