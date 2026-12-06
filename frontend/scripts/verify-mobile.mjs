import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const chromePath = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : 'chromium')
const atlasPerf = process.argv.includes('--atlas-perf')
const baseline = process.env.ATLAS_BASELINE || (atlasPerf
  ? 'c74b18b65fea8a23abb8e0e750581595534219f8'
  : '5e4c6bcb3581356ace4854e30e8f0ae3fe104ac3')
const routes = new Map([
  ['/', ['living-atlas/index.html', 'text/html']],
  ['/relay.html', ['frontend/public/relay.html', 'text/html']],
  ['/relay-layout.css', ['frontend/public/relay-layout.css', 'text/css']],
  ['/relay-live.js', ['frontend/public/relay-live.js', 'text/javascript']],
  ['/demo/research-case.json', ['frontend/public/demo/research-case.json', 'application/json']],
])
const atlasFiles = atlasPerf ? {
  baseline: execFileSync('git', ['show', `${baseline}:living-atlas/index.html`], { cwd: root }),
  current: await readFile(join(root, 'living-atlas/index.html')),
} : null
const research = new Map()
const json = (response, value) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))

async function researchFixture(path, request, response) {
  const session = path.match(/^\/api\/research\/session\/([^/]+)\/run$/)?.[1]
  if (session) {
    const runId = `fixture-${session}`
    if (!research.has(runId)) research.set(runId, { session })
    return json(response, { run_id: runId })
  }
  const stream = path.match(/^\/api\/research\/runs\/([^/]+)\/events$/)?.[1]
  if (stream && research.has(stream)) {
    const run = research.get(stream)
    const event = { run_id: stream, session_id: run.session, seq: 1, type: 'node_started', node: 'deep_scout' }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write(`data: ${JSON.stringify(event)}\n\n`)
    run.sse = response
    return
  }
  if (path === '/api/research/report' && request.method === 'POST') {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const input = JSON.parse(Buffer.concat(chunks))
    const runId = `fixture-${input.session_id}`
    if (!research.has(runId)) research.set(runId, { session: input.session_id })
    research.get(runId).report = response
    return
  }
  json(response, {})
}

const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
  const old = path.startsWith('/baseline/')
  const route = routes.get(old ? path.slice('/baseline'.length) : path)
  if (path.startsWith('/api/') || path.startsWith('/baseline/api/')) {
    return researchFixture(path, request, response)
  }
  if (!route) {
    response.writeHead(404).end()
    return
  }
  const [file, type] = route
  try {
    const bytes = atlasFiles && file === 'living-atlas/index.html'
      ? atlasFiles[old ? 'baseline' : 'current']
      : old ? execFileSync('git', ['show', `${baseline}:${file}`], { cwd: root }) : await readFile(join(root, file))
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(bytes)
  } catch {
    response.writeHead(500).end()
  }
}).listen(0, '127.0.0.1')

const profile = await mkdtemp(join(tmpdir(), 'atlas-mobile-'))
const chrome = spawn(chromePath, [
  '--headless', '--disable-background-networking', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, 'about:blank',
], { windowsHide: true, stdio: 'ignore' })
let socket
try {
  if (!server.listening) await once(server, 'listening')
  const site = `http://127.0.0.1:${server.address().port}`
  let port
  for (let attempt = 0; attempt < 80 && !port; attempt++) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8')
      .then(value => value.split(/\r?\n/)[0]).catch(() => null)
    if (!port) await wait(100)
  }
  assert.ok(port, 'Chromium started. Set CHROME_PATH if installed elsewhere.')
  const [page] = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json())
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await once(socket, 'open')
  let sequence = 0
  const pending = new Map()
  const errors = []
  const downloads = new Set()
  socket.onmessage = event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails)
    if (message.method === 'Browser.downloadProgress' && message.params.state === 'completed') downloads.add(message.params.guid)
    if (pending.has(message.id)) pending.get(message.id)(message)
  }
  const send = async (method, params = {}) => {
    const id = ++sequence
    try {
      const message = await new Promise(resolve => {
        pending.set(id, resolve)
        socket.send(JSON.stringify({ id, method, params }))
      })
      if (message.error) throw Error(`${method}: ${message.error.message}`)
      return message.result
    } finally {
      pending.delete(id)
    }
  }
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true })
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const until = async (expression, label = expression) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await evaluate(expression)) return
      await wait(50)
    }
    throw Error(label)
  }
  const element = selector => `document.querySelector(${JSON.stringify(selector)})`
  const open = async (path, ready) => {
    const previousDocument = await evaluate('performance.timeOrigin')
    await send('Page.navigate', { url: site + path })
    await until(`performance.timeOrigin !== ${previousDocument} && location.href === ${JSON.stringify(site + path)} && (${ready})`)
  }
  const viewport = async (width, height, mobile) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile })
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 })
  }
  const checkTarget = async (selector, scroll = false) => evaluate(`(() => {
    const element = ${element(selector)};
    if (!element) return null;
    if (${scroll}) element.scrollIntoView({block:'center',inline:'nearest'});
    const rect = element.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const front = document.elementFromPoint(x,y);
    return { x, y, left: rect.left, right: rect.right, width: rect.width, height: rect.height,
      hit: element.contains(front), front: front?.closest('[id]')?.id };
  })()`)
  const touch = async (selector) => {
    let target = await checkTarget(selector, true)
    for (let attempt = 0; !target?.hit && attempt < 12; attempt++) {
      await wait(50)
      target = await checkTarget(selector)
    }
    assert.ok(target?.hit, `Tap target covered or missing: ${selector} ${JSON.stringify(target)}`)
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: target.x, y: target.y }] })
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.atlasContourDraws = 0;
    const clearRect = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.id === 'terrain') window.atlasContourDraws++;
      return clearRect.apply(this, args);
    };
  ` })

  if (atlasPerf) {
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.atlasLongTasks = [];
      new PerformanceObserver(list => atlasLongTasks.push(...list.getEntries()))
        .observe({type:'longtask', buffered:true});
      addEventListener('click', event => {
        if (event.target.closest('.node[data-id=relay]')) {
          performance.mark('atlas-open');
          requestAnimationFrame(() => requestAnimationFrame(() => performance.mark('atlas-open-frame')));
        }
      }, true);
    ` })
    await viewport(390, 844, true)
    await send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await send('Network.enable')
    await send('Network.setCacheDisabled', { cacheDisabled: true })
    const samples = { baseline: [], current: [] }
    for (let run = 0; run < 5; run++) {
      const order = run % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline']
      for (const kind of order) {
        const path = kind === 'baseline' ? '/baseline/' : '/'
        await open(path, '!!document.querySelector(".node[data-id=relay]")')
        await until('!!performance.getEntriesByName("first-contentful-paint")[0]')
        await wait(300)
        const startup = await evaluate('({fcp:performance.getEntriesByName("first-contentful-paint")[0].startTime,long:atlasLongTasks.reduce((sum,t)=>sum+t.duration,0),draws:atlasContourDraws})')
        await touch('.node[data-id=relay]')
        await until('!!document.querySelector("#unfold.visible #content a[href=\x27/relay.html\x27]") && performance.getEntriesByName("atlas-open-frame").length')
        await wait(150)
        const detail = await evaluate('({open:performance.getEntriesByName("atlas-open-frame")[0].startTime-performance.getEntriesByName("atlas-open")[0].startTime,draws:atlasContourDraws})')
        samples[kind].push({ ...startup, open: detail.open, detailDraws: detail.draws - startup.draws })
      }
    }
    console.log(JSON.stringify(samples, null, 2))
    assert.deepEqual(errors.map(error => error.exception?.description || error.text), [])
    if (!process.argv.includes('--baseline')) {
      assert.ok(samples.current.every(sample => sample.draws === 0 && sample.detailDraws === 0),
        'Mobile navigation and details do not draw the contour canvas')
    }
  } else {
    await viewport(1440, 900, false)
    const relayReady = '!!document.querySelector("#mainNav button")'
    const desktop = async prefix => {
      await open(prefix + '/relay.html', relayReady)
      return evaluate(`['.global-header','.sidebar','#projectHead','#canvasScroll','.chat-bar','.zoom-dock'].map(selector => {
        const element = document.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return [rect.x,rect.y,rect.width,rect.height];
      })`)
    }
    assert.deepEqual(await desktop(''), await desktop('/baseline'), 'Desktop Relay keeps the same layout')
    const desktopAtlas = async prefix => {
      await open(prefix + '/', 'document.querySelector("#world").style.transform !== ""')
      return evaluate(`['#brand','#origin','.node[data-id=relay]','#cart-scale'].map(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return [rect.x,rect.y,rect.width,rect.height];
      })`)
    }
    assert.deepEqual(await desktopAtlas(''), await desktopAtlas('/baseline'), 'Desktop Atlas keeps the same layout')

    if (process.argv.includes('--baseline')) {
      for (const [width, height] of [[390, 844], [768, 1024]]) {
        await viewport(width, height, true)
        await open('/baseline/', '!!document.querySelector(".node[data-id=relay]")')
        await wait(400)
        const before = await evaluate('atlasContourDraws')
        await wait(600)
        const repaints = await evaluate('atlasContourDraws') - before
        const mapTarget = await checkTarget('.node[data-id=relay]')
        await open('/baseline/relay.html', relayReady)
        const composer = await checkTarget('#chatInput')
        await touch('#mainNav [data-view=projects]')
        const projects = await checkTarget('#otherView [data-action=newProject]')
        await touch('#otherView [data-action=newProject]')
        await evaluate(`document.querySelector('#newProjectTitle').value = 'Baseline';`)
        await touch('#modalContent [data-action=saveProject]')
        const activeComposer = await checkTarget('#chatInput')
        console.log(JSON.stringify({ width, height, atlas: { repaints, relayNode: mapTarget }, relay: { composer, projects, activeComposer } }))
      }
    } else {
      for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1024, 768]]) {
        await viewport(width, height, true)
        await open('/', '!!document.querySelector(".node[data-id=relay]")')
        await wait(400)
        const before = await evaluate('atlasContourDraws')
        await wait(600)
        assert.equal(await evaluate('atlasContourDraws'), before, 'Atlas idle contours stop repainting on touch')
        const node = await checkTarget('.node[data-id=relay]')
        assert.ok(node.left >= 0 && node.right <= width && node.height >= 44, 'Relay map node fits the viewport and has a touch target')
        await touch('.node[data-id=relay]')
        await until('!!document.querySelector("#unfold.visible #content a[href=\x27/relay.html\x27]")')
        await touch('#content a[href="/relay.html"]')
        await until(relayReady)
        assert.ok((await checkTarget('#chatInput'))?.hit, 'Research composer is tappable')
        await touch('#mainNav [data-view=projects]')
        await until('document.querySelector("#otherView h2")?.textContent === "项目管理"')
        await touch('#otherView [data-action=newProject]')
        await until('!!document.querySelector("#newProjectTitle")')
        await evaluate(`document.querySelector('#newProjectTitle').value = '移动端研究 ${width}';`)
        await touch('#modalContent [data-action=saveProject]')
        await until(`document.querySelector('#projectSummary h1')?.textContent === '移动端研究 ${width}'`)
        await touch('#mainNav [data-view=knowledge]')
        await until('document.querySelector("#otherView h2")?.textContent === "项目知识库"')
        await touch('#mainNav [data-view=chat]')
        await until('document.querySelector("#otherView h2")?.textContent === "对话记录"')
        await touch('#mainNav [data-view=settings]')
        await until('!!document.querySelector("#settingsTheme")')
        await touch('#modalContent [data-action=closeModal]')
        await touch('#mainNav [data-view=workspace]')
        assert.ok((await checkTarget('#chatInput'))?.hit, 'Composer remains tappable with an open project')
        await evaluate(`document.querySelector('#chatInput').value = 'Solar test ${width}';`)
        await touch('#sendIcon')
        await until('document.querySelector("#stage-1 .node-status")?.textContent === "执行中"', 'Live stage updates after SSE')
        const run = [...research.entries()].at(-1)
        assert.ok(run?.[1].sse && run[1].report, 'SSE attached and the research request reached the test backend')
        json(run[1].report, { run_id: run[0], title: '移动端报告', summary: '测试结果', references: [] })
        run[1].sse.end()
        await until('document.querySelector("#stage-7 .node-status")?.textContent === "已完成"', 'Final report stage becomes ready')
        await touch('#stage-7 .node-top')
        await until('!!document.querySelector("#modalContent .report-paper")', 'Final report opens from the last stage')
        const downloadPath = join(profile, `export-${width}`)
        await mkdir(downloadPath)
        await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath, eventsEnabled: true })
        const previousDownloads = downloads.size
        await touch('#modalContent .report-paper [data-action=exportReport]')
        for (let attempt = 0; downloads.size === previousDownloads && attempt < 30; attempt++) await wait(100)
        assert.equal(downloads.size, previousDownloads + 1, 'Markdown export completes')
        assert.match(await readFile(join(downloadPath, 'RELAY_Research_Report.md'), 'utf8'), /移动端报告/)
        await touch('#modalContent [data-action=closeModal]')
        console.log(`${width}x${height}: Atlas map and Relay link, project creation, composer, knowledge, history, settings, SSE update and report passed.`)
      }
      await viewport(390, 430, true)
      await until('innerHeight === 430')
      assert.ok((await checkTarget('#chatInput'))?.hit, 'Composer remains usable in a short visual viewport')
      console.log('Desktop layout comparison and short mobile viewport passed.')
    }
    assert.deepEqual(errors.map(error => error.exception?.description || error.text), [], 'No uncaught page error')
  }
} finally {
  socket?.close()
  chrome.kill()
  server.closeAllConnections()
  server.close()
}
