// Keeps the window open and runs the steps that `do` sends.
import {execFileSync} from 'node:child_process'
import {createServer} from 'node:net'
import {inspect} from 'node:util'
import {writeFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
const run = process.env.RUN, project = process.env.PROJECT
const HELP = `Steps are JavaScript, run in order, with await. What you return is printed.
  click('Text')        presses the button, tab, row or menu item with that text, title or label (rightClick, doubleClick too)
  clickAt(x, y)        presses a place in the window
  click on a text field works by its label or its grey hint; fields without one show as "text field 1"
  type('text')         types with the keyboard.   key('ctrl+s')  presses keys (xdotool names: Return, Escape, Tab, ctrl+shift+a)
  scroll(x, y, lines)  turns the wheel there, down is positive
  seen()               everything you can press now.   body()  all text on the screen
  shot('name')         a picture, the path is returned
  until(() => ..., 'what')  waits until something is true, 20 seconds at most.   wait(ms)
  js('return ...')     runs in the window itself
  page('Title')        goes on in another window of the app (Electron), pages() lists them
  sh('git status')     runs in the project folder (its path is in project)
Example:  await click('cart.ts'); await type('x'); return await shot('typed')`
const port = process.argv[2], electron = process.env.KIND === 'electron', handed = process.platform !== 'linux'
let socket, seq = 0; const pending = new Map()
const connect = url => new Promise((res, rej) => {
  const s = new WebSocket(url); s.onerror = () => rej(Error('no test connection')); s.onopen = () => { socket = s; res() }
  s.onmessage = e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id) }
  s.onclose = () => { if (s === socket && !electron) { console.log('the app closed'); process.exit(1) } }
})
// Electron apps can have several windows: the newest one that shows something, or the one you name.
const pages = async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(t => t.type === 'page' && !/^(devtools|about):/.test(t.url))
let at = ''; const page = async (name = '') => { const all = await pages(), p = all.find(t => name && (t.title + t.url).includes(name)) ?? (name ? null : all.find(t => t.id === at) ?? all[0]); if (!p) throw Error(`no window "${name}". Open: ${all.map(t => t.title || t.url).join(', ')}`); if (p.id !== at || socket?.readyState !== 1) { at = p.id; const old = socket; await connect(p.webSocketDebuggerUrl); old?.close() } return p.title || p.url }
for (let i = 0; ; i++) { try { electron ? await page() : await connect('ws://127.0.0.1:' + port); break } catch (e) { if (i > 120) throw e; await wait(500) } }
const ask = m => new Promise((res, rej) => { const id = electron ? ++seq : String(++seq), t = setTimeout(() => { pending.delete(id); rej(Error('the window did not answer in 15 seconds')) }, 15000); pending.set(id, r => { clearTimeout(t); res(r) }); socket.send(JSON.stringify({id, ...m})) })
const cdp = async (method, params) => { if (socket.readyState !== 1) await page(); const m = await ask({method, params}); if (m.error) throw Error(m.error.message); return m.result }
const js = async script => {
  if (!electron) { const m = await ask({command: 'execute_js', args: {script, windowLabel: 'main'}}); if (m.success) return m.data; throw Error(typeof m.error === 'string' ? m.error : JSON.stringify(m.error)) }
  if (socket.readyState !== 1) await page()
  const m = await ask({method: 'Runtime.evaluate', params: {expression: `(async()=>{${script}\n})()`, awaitPromise: true, returnByValue: true}})
  if (m.error || m.result.exceptionDetails) throw Error(m.error?.message ?? m.result.exceptionDetails.exception?.description ?? 'failed'); return m.result.result.value
}
const until = async (fn, what = 'that', ms = 20000) => { const t = Date.now(); let last; while (Date.now() - t < ms) { try { last = await fn(); if (last) return last } catch (e) { last = e.message } await wait(80) } throw Error(`waited ${ms / 1000} seconds for ${what}${last ? ': ' + last : ''}`) }
const x = (...a) => execFileSync('xdotool', a.map(String), {encoding: 'utf8', env: {...process.env, LD_LIBRARY_PATH: process.env.TOOLS_LIB}})
// names of what can be pressed, only what is really on top at its middle
const FIND = `const all=[...document.querySelectorAll('button,a,input,select,textarea,summary,[role=button],[role=option],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=treeitem],[role=tab],[role=checkbox],[role=switch],[role=radio],[role=link],[role=row],[role=textbox],[role=combobox],[contenteditable=true],[contenteditable=""]')].map(b=>{const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+Math.min(r.height/2,14);const top=document.elementFromPoint(x,y);return {b,x,y,ok:r.width>1&&r.height>1&&top&&(b.contains(top)||top.contains(b)),off:!!b.disabled||b.getAttribute('aria-disabled')==='true',text:b.matches('textarea,[role=textbox],[contenteditable],input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])'),names:[b.innerText,b.title,b.getAttribute('aria-label'),b.placeholder,b.getAttribute('data-placeholder'),b.getAttribute('aria-placeholder'),b.labels?.[0]?.innerText].filter(Boolean).map(t=>t.trim().replace(/\\s+/g,' ')).filter(Boolean)}}).filter(e=>e.ok);let field=0;for(const e of all)if(e.text&&!e.names.length)e.names.push('text field '+ ++field);`
const find = name => js(`${FIND}const w=${JSON.stringify(name)};const hit=f=>all.filter(e=>e.names.some(f)).sort((a,b)=>a.names[0].length-b.names[0].length)[0];const e=hit(t=>t===w)||hit(t=>t.startsWith(w))||hit(t=>t.toLowerCase().includes(w.toLowerCase()));return e?{off:e.off,at:[e.x,e.y]}:null`)
// Linux: the real mouse and keyboard of the private screen. Windows and Mac: the window is handed the same events, because a hidden desktop gets no real ones.
const KEYS = {return: ['Enter', 13, '\r'], enter: ['Enter', 13, '\r'], escape: ['Escape', 27], esc: ['Escape', 27], tab: ['Tab', 9], backspace: ['Backspace', 8], delete: ['Delete', 46], space: [' ', 32, ' '], up: ['ArrowUp', 38], down: ['ArrowDown', 40], left: ['ArrowLeft', 37], right: ['ArrowRight', 39], home: ['Home', 36], end: ['End', 35], prior: ['PageUp', 33], page_up: ['PageUp', 33], next: ['PageDown', 34], page_down: ['PageDown', 34]}
const where = async (a, b) => { const [p, q] = await js('return [screenX,screenY]'); return [Math.round(p + a), Math.round(q + b)] }
const hands = handed ? {
  click: async (a, b, button = 1, times = 1) => { const m = {x: a, y: b, button: button === 3 ? 'right' : 'left'}; await cdp('Input.dispatchMouseEvent', {...m, type: 'mouseMoved', button: 'none'}); await wait(60); for (let i = 1; i <= times; i++) for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', {...m, type, clickCount: i}) },
  scroll: (a, b, n) => cdp('Input.dispatchMouseEvent', {type: 'mouseWheel', x: a, y: b, deltaX: 0, deltaY: n * 100}),
  type: async t => { for (const c of t) c === '\n' ? await hands.key('Return') : await cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: c, text: c}).then(() => cdp('Input.dispatchKeyEvent', {type: 'keyUp', key: c})) },
  key: async k => {
    const parts = k.split('+').map(p => p.toLowerCase()), name = parts.pop(), modifiers = parts.reduce((m, p) => m | ({alt: 1, ctrl: 2, super: 4, cmd: 4, shift: 8}[p] ?? 0), 0)
    const [key, code, text] = KEYS[name] ?? (/^f\d+$/.test(name) ? [name.toUpperCase(), 111 + +name.slice(1)] : name.length === 1 ? [modifiers & 8 ? name.toUpperCase() : name, name.toUpperCase().charCodeAt(0), name] : (() => { throw Error(`unknown key ${k}`) })())
    const e = {key, windowsVirtualKeyCode: code, code: /^[a-z]$/.test(name) ? 'Key' + name.toUpperCase() : /^\d$/.test(name) ? 'Digit' + name : key === ' ' ? 'Space' : key, modifiers}
    await cdp('Input.dispatchKeyEvent', {...e, type: 'keyDown', ...(text && !(modifiers & 7) ? {text} : {})}); await cdp('Input.dispatchKeyEvent', {...e, type: 'keyUp'})
  },
  shot: async f => writeFileSync(f, Buffer.from((await cdp('Page.captureScreenshot', {format: 'png'})).data, 'base64')),
} : {
  click: async (a, b, button = 1, times = 1) => { x('mousemove', ...await where(a, b)); await wait(60); x('click', '--repeat', times, '--delay', 60, button) },
  scroll: async (a, b, n) => x('mousemove', ...await where(a, b), 'click', '--repeat', Math.abs(n), '--delay', 20, n > 0 ? 5 : 4),
  type: async t => x('type', '--delay', 12, '--', t),
  key: async k => x('key', k),
  shot: async f => { const [w, h, a, b] = await js('return [innerWidth,innerHeight,screenX,screenY]'); execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'x11grab', '-draw_mouse', '0', '-video_size', Math.min(w, W - a) + 'x' + Math.min(h, H - b), '-i', process.env.DISPLAY + '+' + a + ',' + b, '-frames:v', '1', '-y', f]) },
}
const press = async (name, ...how) => { const e = await until(() => find(name), `"${name}" on the screen`, 8000); if (e.off) throw Error(`"${name}" is switched off`); await hands.click(...e.at, ...how); await wait(350) }
const shot = async (name = 'screen') => { await wait(400); const f = `${run}/${String(name).replace(/[^\w-]/g, '_')}.png`; await hands.shot(f); return f }
const tools = {js, ...(electron ? {page, pages: async () => (await pages()).map(t => t.title || t.url)} : {}), until, wait, shot, project, clickAt: async (a, b) => { await hands.click(a, b); await wait(350) }, scroll: async (a, b, n) => { await hands.scroll(a, b, n); await wait(350) },
  click: n => press(n), rightClick: n => press(n, 3), doubleClick: n => press(n, 1, 2),
  type: async t => { await hands.type(t); await wait(200) }, key: async (...k) => { for (const one of k) await hands.key(one); await wait(300) },
  body: () => js('return document.body.innerText'), seen: () => js(`${FIND}return all.map(e=>(e.off?'(off) ':'')+[...new Set(e.names)].join(' | ').slice(0,90)).filter((t,i,l)=>t&&l.indexOf(t)===i)`),
  sh: c => execFileSync(process.env.SHELL_PROGRAM || 'bash', ['-c', c], {cwd: project, encoding: 'utf8', timeout: 60000, windowsHide: true})}
const AsyncFunction = (async () => {}).constructor
const show = v => v === undefined ? 'done' : typeof v === 'string' ? v : Array.isArray(v) && v.every(i => typeof i === 'string') ? v.join('\n') : inspect(v, {depth: 6, breakLength: 140})
await until(async () => (await tools.seen()).length, 'something to press', 90000)
const [W, H] = process.env.SIZE.split('x').map(Number)
if (!handed) for (const w of x('search', '--onlyvisible', '--name', '.').trim().split('\n')) { x('windowmove', w, 0, 0, 'windowsize', w, W, H); x('windowfocus', w) }
await wait(500)
let last = Date.now(), turn = Promise.resolve()
setInterval(() => { if (Date.now() - last > 20 * 60000) { console.log('closed after 20 minutes without a step'); process.exit(0) } }, 10000)
const limit = (job, ms) => Promise.race([job, wait(ms, null, {ref: false}).then(() => { throw Error(`these steps took longer than ${ms / 1000} seconds. Split them, or wait for something with until(...)`) })])
const answer = async text => {
  last = Date.now(); let out
  try { out = '1' + (text === 'help' ? HELP : show(await limit(new AsyncFunction(...Object.keys(tools), text)(...Object.values(tools)), 90000))) } catch (e) { const f = await limit(shot('failed'), 15000).catch(() => ''); out = `0${e.message}${f ? '\nPicture: ' + f : ''}` }
  last = Date.now(); return out
}
createServer({allowHalfOpen: true}, c => {
  let text = '', asked = false; c.on('error', () => {})
  const go = () => {
    if (asked) return; asked = true; text = text.replace(/\0$/, '').trim()
    if (text === 'close') return c.end('1closed', () => { if (process.env.APP_PID) try { process.kill(+process.env.APP_PID) } catch {} process.exit(0) }) // never behind a step that hangs
    turn = turn.then(() => answer(text)).then(out => c.end(out))
  }
  c.on('data', d => { text += d; if (text.endsWith('\0')) go() }); c.on('end', go) // a Windows pipe can't say "that was all", so a zero does
}).listen(process.env.PIPE || run + '/sock', () => console.log('ready'))
