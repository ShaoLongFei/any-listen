const $ = selector => document.querySelector(selector)
const results = $('#results'), heading = $('#heading'), player = $('#player'), now = $('#now')
let source, view = 'charts', activeRequest, sequence = [], current, history = [], queue = [], lastItems = []
const labels = { charts: '榜单', playlists: '歌单', history: '播放历史', queue: '播放队列', search: '搜索结果' }
function element(tag, text, className) {
  const node = document.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  return node
}
function button(text, action, className = 'icon') {
  const node = element('button', text, className)
  node.type = 'button'
  node.onclick = action
  return node
}
function relative(path) { return './' + path.slice(1) }
function syncViewButtons() {
  for (const control of document.querySelectorAll('[data-view]')) {
    control.setAttribute('aria-pressed', String(control.dataset.view === view))
  }
}
function play(track) {
  if (!track || !/^\/guest\/audio\/[a-f0-9]{32}$/.test(track.play)) return
  current = track
  player.src = relative(track.play)
  now.textContent = `${track.name} · ${track.singer}`
  history = [track, ...history.filter(item => item.play !== track.play)].slice(0, 30)
  render(lastItems)
  void player.play().catch(() => { if (current === track) now.textContent = '无法播放，请重新搜索或选择其他歌曲' })
}
function next() {
  const pos = sequence.indexOf(current)
  const item = queue.shift() || sequence[pos + 1]
  $('#queueCount').textContent = queue.length
  if (item) play(item)
  if (view === 'queue') render(queue)
}
function render(items) {
  lastItems = items
  results.replaceChildren()
  if (!items.length) {
    results.append(element('p', '暂无内容', 'empty'))
    return
  }
  for (const item of items) {
    const isPlaying = Boolean(current && item.play && current.play === item.play)
    const row = element('div', '', isPlaying ? 'song playing' : 'song'), label = element('span', '')
    label.append(element('b', item.name), element('small', item.singer || ''))
    row.append(label)
    if (item.play) {
      const actions = element('div', '', 'actions')
      actions.append(button('播放', () => { sequence = items.slice(); play(item) }, 'icon primary'))
      if (view !== 'queue') actions.append(button('加入队列', () => { if (queue.length < 100) queue.push(item); $('#queueCount').textContent = queue.length }))
      row.append(actions)
    } else if (/^\/guest\/(charts|playlists)\/[a-f0-9]{32}$/.test(item.detail)) {
      row.append(button('查看曲目', () => load(view, item)))
    }
    results.append(row)
  }
}
async function load(nextView, entry) {
  activeRequest?.abort()
  const controller = activeRequest = new AbortController()
  view = nextView
  syncViewButtons()
  heading.textContent = entry?.name || labels[view]
  if (view === 'history' || view === 'queue') return render(view === 'history' ? history : queue)
  if (!source) return
  const query = new URLSearchParams({ source })
  if (view === 'search') query.set('q', $('#q').value.trim())
  results.replaceChildren(element('p', '加载中…', 'empty'))
  try {
    const response = await fetch(entry ? relative(entry.detail) : `./guest/${view}?${query}`, { signal: controller.signal, credentials: 'omit' })
    if (!response.ok) throw Error()
    const items = await response.json()
    if (!controller.signal.aborted) render(items)
  } catch { if (!controller.signal.aborted) results.replaceChildren(element('p', '暂时无法获取音乐，请稍后重试', 'empty')) }
}
async function init() {
  // A routing hint only. The full renderer still validates the device token on the server.
  try {
    if (localStorage.getItem('IPC_CLIENT_KEY_' + document.body.dataset.deviceKey)) {
      location.replace('?device=1' + location.hash); return
    }
  } catch {}
  try {
    const response = await fetch('./guest/platforms', { credentials: 'omit' })
    if (!response.ok) throw Error()
    const platforms = await response.json()
    if (!platforms.length) throw Error()
    const group = $('#platforms')
    platforms.forEach(({ id, name }, i) => {
      const chip = button(name, () => {
        source = id
        for (const child of group.children) child.setAttribute('aria-pressed', String(child === chip))
        void load(view === 'search' && $('#q').value.trim() ? 'search' : 'charts')
      }, 'chip')
      chip.setAttribute('aria-pressed', String(i === 0)); group.append(chip)
    })
    source = platforms[0].id
    void load('charts')
  } catch { results.replaceChildren(element('p', '音乐平台暂不可用，请稍后刷新', 'empty')) }
}
const input = $('#q'), recent = $('#recent'), historyKey = 'guest.search.history.v1'
let terms = [], managing = false, composing = false
try {
  const stored = JSON.parse(localStorage.getItem(historyKey))
  if (Array.isArray(stored)) terms = stored.filter(word => typeof word === 'string' && word.length <= 100).slice(0, 10)
} catch { /* storage may be disabled */ }
function saveTerms(values) {
  terms = values.slice(0, 10)
  try { localStorage.setItem(historyKey, JSON.stringify(terms)) } catch {}
}
function showTerms() {
  recent.hidden = !terms.length || !!input.value.trim()
  recent.replaceChildren()
  if (recent.hidden) return
  recent.append(element('small', '最近搜索'), button(managing ? '完成' : '管理', () => { managing = !managing; showTerms() }))
  if (managing) recent.append(button('清空', () => { saveTerms([]); managing = false; showTerms(); input.focus() }))
  for (const word of terms) recent.append(button(managing ? `${word} ×` : word, () => {
    if (managing) { saveTerms(terms.filter(term => term !== word)); showTerms() }
    else { input.value = word; $('form').requestSubmit() }
  }, 'chip'))
}
input.onfocus = input.oninput = showTerms
input.oncompositionstart = () => { composing = true }
input.oncompositionend = () => { composing = false }
input.onkeydown = event => {
  if (event.key === 'Enter' && (event.isComposing || composing || event.keyCode === 229)) event.preventDefault()
  if (event.key === 'Escape') recent.hidden = true
}
document.addEventListener('pointerdown', event => { if (event.target !== input && !recent.contains(event.target)) recent.hidden = true })
$('form').onsubmit = event => {
  event.preventDefault()
  const term = input.value.trim()
  if (composing || !term) return
  if (!term.startsWith('>')) saveTerms([term, ...terms.filter(item => item !== term)])
  managing = false; recent.hidden = true
  void load('search')
}
for (const control of document.querySelectorAll('[data-view]')) control.onclick = () => load(control.dataset.view)
$('#next').onclick = next
player.onended = next
void init()
