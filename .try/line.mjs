// A direct line to a lent machine, so a step takes a second instead of ten. Used by try-on.py, from both ends.
// The machine is public, so the address alone may not be enough: it only takes what is signed with a key that never leaves us,
// and it runs every step once, however often it is asked. Over there: serve() and tunnel(). Here:
//   node line.mjs key FILE             makes the key, prints the public half
//   node line.mjs ask FILE URL FOLDER  sends the step from stdin, saves the files, prints {text, code}. Exit 3: no answer
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify} from 'node:crypto'
import {spawn, spawnSync} from 'node:child_process'
import {chmodSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {dirname, join, relative, resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

/** work(step) → {text, code, files: paths under `root`}. Port 0 picks a free one. */
export async function serve({pub, root, work}) {
  const key = createPublicKey({key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki'}), steps = new Map()
  const pack = ({text, code, files = []}) => { let room = 60 << 20; const sent = [], left = []; for (const f of files) { const size = statSync(f).size; if (size > room) { left.push(relative(root, f)); continue } room -= size; sent.push({name: relative(root, f).replaceAll('\\', '/'), data: readFileSync(f).toString('base64')}) } return {text: text + (left.length ? `\nToo big to send: ${left.join(', ')}` : ''), code, files: sent} }
  const server = createServer(async (q, a) => {
    const say = (n, x) => { a.writeHead(n, {'content-type': 'application/json'}); a.end(JSON.stringify(x)) }
    if (q.method === 'GET') return say(200, {})
    try {
      const parts = []; let size = 0; for await (const p of q) { if ((size += p.length) > 1 << 20) return q.destroy(); parts.push(p) }
      const body = Buffer.concat(parts); if (!verify(null, body, key, Buffer.from(String(q.headers['x-sign']), 'base64'))) return say(403, {})
      const step = JSON.parse(body); if (!steps.has(step.id)) steps.set(step.id, work(step).then(pack).catch(e => ({text: String(e), code: 1, files: []})))
      say(200, await Promise.race([steps.get(step.id), wait(20000).then(() => ({running: true}))]))
    } catch { if (!a.headersSent) say(400, {}) }
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r)); return {port: server.address().port, stop: () => { server.close(); server.closeAllConnections() }}
}

const TUNNEL = 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/', KINDS = {
  darwin: ['cloudflared-darwin-arm64.tgz', '9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3'], linux: ['cloudflared-linux-amd64', '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2'], win32: ['cloudflared-windows-amd64.exe', '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264']}
/** An address on the internet for `port`, '' when there is none to get: then everything goes the slow way. */
export async function tunnel(port, dir, env) {
  let p; const stop = () => p?.kill()
  try {
    const [name, sum] = KINDS[process.platform], data = Buffer.from(await (await fetch(TUNNEL + name, {signal: AbortSignal.timeout(60000)})).arrayBuffer())
    if (createHash('sha256').update(data).digest('hex') !== sum) throw Error('not the expected file')
    mkdirSync(dir, {recursive: true}); let file = join(dir, name); writeFileSync(file, data); if (name.endsWith('.tgz')) { spawnSync('tar', ['xzf', file, '-C', dir]); file = join(dir, 'cloudflared') } if (process.platform !== 'win32') chmodSync(file, 0o755)
    p = spawn(file, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {env, stdio: ['ignore', 'ignore', 'pipe']}); p.on('error', () => {})
    let said = ''; p.stderr.on('data', d => (said = (said + d).slice(-20000))); let url = ''
    for (let i = 0; i < 300 && !/Registered tunnel connection/.test(said); i++) await wait(100)
    url = said.match(/https:\/\/[\w-]+\.trycloudflare\.com/)?.[0] ?? ''; if (!url || !/Registered/.test(said)) throw Error('no tunnel')
    return {url, stop}
  } catch { stop(); return {url: '', stop: () => {}} }
}

async function ask(file, url, folder) {
  const step = {id: randomUUID(), ...JSON.parse(readFileSync(0, 'utf8'))}, body = Buffer.from(JSON.stringify(step)), head = {'x-sign': sign(null, body, createPrivateKey(readFileSync(file))).toString('base64')}
  let quiet = Date.now(); const end = quiet + 13 * 60000 // asking again is safe: the same step runs once
  while (Date.now() < end && Date.now() - quiet < 45000) {
    const r = await fetch(url, {method: 'POST', body, headers: head, signal: AbortSignal.timeout(60000)}).then(async r => r.ok ? r.json() : null).catch(() => null)
    if (!r) { await wait(700); continue }
    quiet = Date.now(); if (r.running) continue
    for (const f of r.files) { const to = resolve(folder, f.name); if (relative(resolve(folder), to).startsWith('..')) continue; mkdirSync(dirname(to), {recursive: true}); writeFileSync(to, Buffer.from(f.data, 'base64')) }
    process.stdout.write(JSON.stringify({text: r.text, code: r.code})); return 0
  }
  return 3
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what, file, url, folder] = process.argv.slice(2)
  if (what === 'key') { const k = generateKeyPairSync('ed25519'); writeFileSync(file, k.privateKey.export({type: 'pkcs8', format: 'pem'}), {mode: 0o600}); process.stdout.write(k.publicKey.export({type: 'spki', format: 'der'}).toString('base64')) }
  else process.exitCode = what === 'ask' ? await ask(file, url, folder) : 2
}
