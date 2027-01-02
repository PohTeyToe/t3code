// faults.mjs   touches 1 GB of fresh memory, no file involved: which page fault counter moves?
const b = process.resourceUsage(), a = []; for (let i = 0; i < 8; i++) a.push(Buffer.alloc(134217728, 1)); const e = process.resourceUsage();
console.log(JSON.stringify({ platform: process.platform, touchedMB: 1024, majorPageFault: e.majorPageFault - b.majorPageFault, minorPageFault: e.minorPageFault - b.minorPageFault, fsRead: e.fsRead - b.fsRead }));
