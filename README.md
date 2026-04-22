# process-inspect

Process tree, CPU, memory, GPU, and load-average inspection helpers for Node.js.

## Install

```bash
npm install @guilhermesilveira/process-inspect
```

## Usage

```ts
import { readProcessTreeSnapshot, readSystemResourceStats } from '@guilhermesilveira/process-inspect';

const system = readSystemResourceStats();
const tree = readProcessTreeSnapshot(process.pid);

console.log(system.loadAvg1m, system.loadAvg5m, system.loadAvg15m);
console.log(system.normalizedLoad1mPct, system.cpuCount);
```
