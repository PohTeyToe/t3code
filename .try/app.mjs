// The steps of open-app on a lent Mac or Windows machine.   node app.mjs open FOLDER [ARGS]   |   node app.mjs do 'STEPS' | help | close
// FOLDER holds the built Electron app's package.json. Its settings go into a new folder; {home} and {project} work in ARGS.
import {execFileSync, spawn} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {connect} from 'node:net'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
const PIPE = process.platform === 'win32' ? '\\\\.\\pipe\\try-app' : '/tmp/try-app.sock', OUT = process.env.OUT ?? tmpdir(), [what, ...rest] = process.argv.slice(2)
const ask = text => new Promise((res, rej) => { const s = connect(PIPE); let out = ''; s.on('error', rej); s.on('data', d => (out += d)); s.on('close', () => res(out)); s.on('connect', () => s.write(text + '\0')) })
if (what === 'do' && rest.length) { const out = await ask(rest.join(' ')).catch(() => '0no app is open'); console.log(out.slice(1)); process.exit(out[0] === '1' ? 0 : 1) }
if (what !== 'open' || !rest.length || !existsSync(join(rest[0], 'package.json'))) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 2).join('\n')); process.exit(2) }
await ask('close').catch(() => {}); if (process.platform !== 'win32') rmSync(PIPE, {force: true})
const folder = resolve(rest.shift()), home = mkdtempSync(join(tmpdir(), 'app-')), project = join(home, 'shop'); mkdirSync(project); writeFileSync(join(project, 'README.md'), '# Shop\n\nA small sample.\n'); execFileSync('git', ['init', '-q', project])
const electron = createRequire(join(folder, 'package.json'))('electron'), log = openSync(join(OUT, 'app.log'), 'w'), fill = a => a.replaceAll('{home}', home).replaceAll('{project}', project), port = 9333
const app = spawn(electron, [`--remote-debugging-port=${port}`, `--user-data-dir=${join(home, 'profile')}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', folder, ...rest.map(fill)], {cwd: folder, detached: true, stdio: ['ignore', log, log]})
const driver = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'driver.mjs'), String(port)], {detached: true, stdio: ['ignore', log, log], env: {...process.env, KIND: 'electron', RUN: OUT, PROJECT: project, PIPE, SIZE: '0x0', APP_PID: String(app.pid)}})
let over = ''; app.on('exit', c => (over = `the app stopped: ${c}`)); driver.on('exit', c => (over ||= `no connection to the app: ${c}`)); app.on('error', e => (over = e.message))
for (let i = 0; i < 180; i++) { if (over) break; if (await ask('return 1').catch(() => '')) { console.log("open. Next: node .try/app.mjs do help"); process.exit(0) } await wait(500) }
console.log(over || 'not open after 90 seconds', '\n' + readFileSync(join(OUT, 'app.log'), 'utf8').slice(-2000)); process.exit(1)
