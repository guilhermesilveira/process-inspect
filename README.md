# process-inspect

Process tree, CPU, memory, and GPU inspection helpers for Node.js.

## Install

```bash
npm install @guilhermesilveira/process-inspect
```

## Usage

```ts
import { readProcessTreeSnapshot, readSystemResourceStats } from '@guilhermesilveira/process-inspect';

const system = readSystemResourceStats();
const tree = readProcessTreeSnapshot(process.pid);
```
