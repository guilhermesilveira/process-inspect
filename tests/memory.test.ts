import { describe, expect, it } from 'vitest';

import { parseMacOsAvailableMemoryBytes, readAvailableMemoryBytes } from '../src/index.js';

describe('parseMacOsAvailableMemoryBytes', () => {
  it('adds reclaimable macOS buckets into available memory', () => {
    const vmStatOutput = [
      'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
      'Pages free:                               144179.',
      'Pages active:                             399113.',
      'Pages inactive:                           414813.',
      'Pages speculative:                         10000.',
      'Pages throttled:                               0.',
    ].join('\n');

    expect(parseMacOsAvailableMemoryBytes(vmStatOutput)).toBe((144179 + 414813 + 10000) * 16384);
  });

  it('returns null when vm_stat does not expose the needed buckets', () => {
    expect(parseMacOsAvailableMemoryBytes('Mach Virtual Memory Statistics:')).toBeNull();
  });
});

describe('readAvailableMemoryBytes', () => {
  it('uses vm_stat on macOS when available', () => {
    const vmStatOutput = [
      'Mach Virtual Memory Statistics: (page size of 4096 bytes)',
      'Pages free:                               10.',
      'Pages inactive:                           20.',
      'Pages speculative:                        30.',
    ].join('\n');

    const available = readAvailableMemoryBytes(() => vmStatOutput, 'darwin', 999);

    expect(available).toBe((10 + 20 + 30) * 4096);
  });

  it('falls back to os.freemem when vm_stat parsing fails', () => {
    const available = readAvailableMemoryBytes(() => 'bad output', 'darwin', 98_765);

    expect(available).toBe(98_765);
  });

  it('uses os.freemem on non-macOS platforms', () => {
    const available = readAvailableMemoryBytes(() => {
      throw new Error('vm_stat should not be called');
    }, 'linux', 54_321);

    expect(available).toBe(54_321);
  });
});
