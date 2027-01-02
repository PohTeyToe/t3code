// hold.mjs FREE_GB   takes memory until only FREE_GB is available, then keeps touching it. Ends when killed.
import os from "node:os";
const target = Number(process.argv[2]) * 2 ** 30, a = [];
const more = () => { if (os.freemem() - 134217728 > target && a.length < 110) { a.push(Buffer.alloc(134217728, a.length + 1)); setImmediate(more); } };
more(); setInterval(() => { for (const b of a) for (let i = 0; i < b.length; i += 4096) b[i]++; }, 5000);
