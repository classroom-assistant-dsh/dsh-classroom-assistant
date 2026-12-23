/* Production classroom appearance controls: theme, reading layout and summary type size.
   This module never reads or writes classroom data and never wraps network functions.
   State: <html data-theme data-layout class="layout-…"> and inline --wa-read-scale.
   Storage: classroomWorkspaceAppearance = { version: 1, theme, layout, size }.
   Optional empty host: <div id="appearanceControls" class="wa-controls"></div>.
   If the host is absent, init() inserts one into .topbar before .topRight. */
(() => {
  'use strict'
  if (window.ClassroomAppearance && typeof window.ClassroomAppearance.init === 'function') return

  const STORAGE_KEY = 'classroomWorkspaceAppearance'
  const STORAGE_VERSION = 1
  const DEFAULT_STATE = Object.freeze({ theme: 'teal', layout: 'split', size: 100 })
  const SIZE_LIMITS = Object.freeze({ min: 80, max: 140, step: 5 })
  const THEMES = Object.freeze([
    { id: 'teal', label: '松石青', note: '清透 · 默认' },
    { id: 'amber', label: '杏纸晨光', note: '柔和 · 暖色' },
    { id: 'blue', label: '雾海蓝', note: '冷静 · 蓝青' },
    { id: 'night', label: '深林夜', note: '低光 · 深色' },
  ])
  const THEME_IDS = new Set(THEMES.map(theme => theme.id))
  const LAYOUTS = new Set(['split', 'notes', 'map'])
  const SWATCHES = Object.freeze({
    teal: 'linear-gradient(135deg,#73e6cc 0 45%,#0f766e 46% 100%)',
    amber: 'linear-gradient(135deg,#ffd29b 0 45%,#b65b35 46% 100%)',
    blue: 'linear-gradient(135deg,#98e5e2 0 45%,#217b9b 46% 100%)',
    night: 'linear-gradient(135deg,#5bdfc9 0 45%,#142d31 46% 100%)',
  })

  const root = document.documentElement
  let state = loadState()
  let host = null
  let menu = null
  let themeButton = null
  let themeLabel = null
  let swatch = null
  let percent = null
  let layoutButtons = []
  let stepButtons = []
  let themeButtons = []
  let resizeFrame = 0

  function defaultState() {
    return { theme: DEFAULT_STATE.theme, layout: DEFAULT_STATE.layout, size: DEFAULT_STATE.size }
  }

  // A numeric old value is clamped into the supported range and snapped to 5%.
  // Missing, non-numeric or non-object data falls back per field, never throws.
  function normalizeSize(value) {
    let number = NaN
    if (typeof value === 'number') number = value
    else if (typeof value === 'string' && value.trim() !== '') number = Number(value)
    if (!Number.isFinite(number)) return DEFAULT_STATE.size
    const bounded = Math.min(SIZE_LIMITS.max, Math.max(SIZE_LIMITS.min, number))
    return Math.round(bounded / SIZE_LIMITS.step) * SIZE_LIMITS.step
  }

  function normalizeState(raw) {
    const next = defaultState()
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return next
    if (THEME_IDS.has(raw.theme)) next.theme = raw.theme
    if (LAYOUTS.has(raw.layout)) next.layout = raw.layout
    if (Object.prototype.hasOwnProperty.call(raw, 'size')) next.size = normalizeSize(raw.size)
    else if (Object.prototype.hasOwnProperty.call(raw, 'fontSize')) next.size = normalizeSize(raw.fontSize)
    return next
  }

  function loadState() {
    let raw = null
    try {
      raw = window.localStorage.getItem(STORAGE_KEY)
    } catch {
      return defaultState()
    }
    if (!raw) return defaultState()
    try {
      return normalizeState(JSON.parse(raw))
    } catch {
      return defaultState()
    }
  }

  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: STORAGE_VERSION,
        theme: state.theme,
        layout: state.layout,
        size: state.size,
      }))
    } catch {
      // Private browsing / disabled storage must not stop the controls working in this page.
    }
  }

  function queueResize() {
    if (resizeFrame || typeof window.requestAnimationFrame !== 'function') return
    resizeFrame = window.requestAnimationFrame(() => {
      resizeFrame = 0
      // Let the existing map fit/zoom handler observe a newly shown or resized pane.
      window.dispatchEvent(new Event('resize'))
    })
  }

  function applyState() {
    root.dataset.theme = state.theme
    root.dataset.layout = state.layout
    for (const layout of LAYOUTS) root.classList.toggle('layout-' + layout, state.layout === layout)
    root.style.setProperty('--wa-read-scale', String(state.size / 100))
    syncControls()
    queueResize()
  }

  function updateState(patch) {
    const previous = { ...state }
    state = normalizeState({ ...state, ...patch })
    saveState()
    applyState()
    if (previous.theme !== state.theme || previous.layout !== state.layout || previous.size !== state.size) {
      window.dispatchEvent(new CustomEvent('classroom:appearancechange', {
        detail: { previous, current: { ...state } },
      }))
    }
  }

  function controlsMarkup() {
    const layoutButtonsMarkup = [
      ['split', '并排', '总结与导图并排'],
      ['notes', '总结铺满', '隐藏导图，让总结铺满工作区'],
      ['map', '导图铺满', '隐藏总结，让导图铺满工作区'],
    ].map(([layout, label, title]) =>
      '<button type="button" data-layout="' + layout + '" title="' + title + '" aria-pressed="false">' + label + '</button>'
    ).join('')
    const themeButtonsMarkup = THEMES.map(theme =>
      '<button type="button" class="wa-theme-option" data-theme="' + theme.id + '" aria-pressed="false">' +
        '<span class="wa-option-swatch ' + theme.id + '"></span>' +
        '<span><b>' + theme.label + '</b><small>' + theme.note + '</small></span>' +
      '</button>'
    ).join('')
    return [
      '<div class="wa-group wa-layout" role="group" aria-label="阅读布局">',
      layoutButtonsMarkup,
      '</div>',
      '<div class="wa-group wa-font" role="group" aria-label="总结正文字号">',
      '<button type="button" class="wa-step" data-step="-5" title="缩小总结正文" aria-label="缩小总结正文">A−</button>',
      '<button type="button" class="wa-percent" id="appearancePercent" title="点击恢复 100%" aria-label="重置总结正文字号为 100%">100%</button>',
      '<button type="button" class="wa-step" data-step="5" title="放大总结正文" aria-label="放大总结正文">A＋</button>',
      '</div>',
      '<div class="wa-theme">',
      '<button type="button" id="appearanceThemeButton" aria-label="更换界面配色" aria-haspopup="true" aria-expanded="false" aria-controls="appearanceThemeMenu" title="更换界面配色">',
      '<span class="wa-swatch" id="appearanceSwatch" data-theme="teal"></span>',
      '<span id="appearanceThemeLabel">松石青</span><span class="wa-chevron">▾</span>',
      '</button>',
      '<div class="wa-theme-menu" id="appearanceThemeMenu" role="group" aria-label="配色主题" hidden>',
      '<header><strong>选一种课堂氛围</strong><span>仅改变界面外观</span></header>',
      '<div class="wa-theme-grid">',
      themeButtonsMarkup,
      '</div>',
      '<div class="wa-theme-foot">选择只保存在本机浏览器，不会改动课堂内容。</div>',
      '</div>',
      '</div>',
    ].join('')
  }

  function collectRefs() {
    menu = host.querySelector('.wa-theme-menu')
    themeButton = host.querySelector('#appearanceThemeButton')
    themeLabel = host.querySelector('#appearanceThemeLabel')
    swatch = host.querySelector('#appearanceSwatch')
    percent = host.querySelector('#appearancePercent')
    layoutButtons = Array.from(host.querySelectorAll('[data-layout]'))
    stepButtons = Array.from(host.querySelectorAll('[data-step]'))
    themeButtons = Array.from(host.querySelectorAll('.wa-theme-option[data-theme]'))
  }

  function syncControls() {
    if (!host) return
    const theme = THEMES.find(item => item.id === state.theme) || THEMES[0]
    if (themeLabel) themeLabel.textContent = theme.label
    if (swatch) {
      swatch.dataset.theme = state.theme
      swatch.style.background = SWATCHES[state.theme]
    }
    layoutButtons.forEach(button => {
      button.setAttribute('aria-pressed', button.dataset.layout === state.layout ? 'true' : 'false')
    })
    themeButtons.forEach(button => {
      button.setAttribute('aria-pressed', button.dataset.theme === state.theme ? 'true' : 'false')
    })
    stepButtons.forEach(button => {
      button.disabled = Number(button.dataset.step) < 0
        ? state.size <= SIZE_LIMITS.min
        : state.size >= SIZE_LIMITS.max
    })
    if (percent) {
      percent.textContent = state.size + '%'
      percent.title = state.size === DEFAULT_STATE.size ? '当前为 100%' : '点击恢复 100%'
      percent.setAttribute('aria-label', '总结正文字号 ' + state.size + '%，点击重置为 100%')
    }
  }

  function resolveTarget(container) {
    if (typeof container === 'string') {
      try {
        return document.querySelector(container)
      } catch {
        return null
      }
    }
    return container && container.nodeType === 1 ? container : null
  }

  function createHost() {
    const element = document.createElement('div')
    element.id = 'appearanceControls'
    element.className = 'wa-controls'
    return element
  }

  function mount(container) {
    if (host) return host
    let target = document.getElementById('appearanceControls')

    if (!target && container !== undefined) {
      const mountPoint = resolveTarget(container)
      if (mountPoint) {
        if (mountPoint.id === 'appearanceControls' || mountPoint.classList.contains('wa-controls')) {
          target = mountPoint
        } else {
          target = createHost()
          mountPoint.appendChild(target)
        }
      }
    }

    if (!target) {
      const topbar = document.querySelector('.topbar')
      if (!topbar) return null
      target = createHost()
      const topRight = topbar.querySelector('.topRight')
      if (topRight && topRight.parentNode === topbar) topbar.insertBefore(target, topRight)
      else topbar.appendChild(target)
    }

    target.classList.add('wa-controls')
    if (!target.hasAttribute('aria-label')) target.setAttribute('aria-label', '页面外观')
    target.innerHTML = controlsMarkup()
    host = target
    collectRefs()
    host.addEventListener('click', handleClick)
    syncControls()
    return host
  }

  function setMenuOpen(open) {
    if (!menu || !themeButton) return
    menu.hidden = !open
    themeButton.setAttribute('aria-expanded', open ? 'true' : 'false')
  }

  function closeMenu(returnFocus) {
    if (!menu || !themeButton) return
    const wasOpen = !menu.hidden
    setMenuOpen(false)
    if (wasOpen && returnFocus) themeButton.focus()
  }

  function handleClick(event) {
    const element = event.target instanceof Element ? event.target : null
    const button = element && element.closest('button')
    if (!button || !host || !host.contains(button)) return
    if (button.dataset.layout) {
      updateState({ layout: button.dataset.layout })
      return
    }
    if (button.dataset.step) {
      updateState({ size: state.size + Number(button.dataset.step) })
      return
    }
    if (button.id === 'appearancePercent') {
      updateState({ size: DEFAULT_STATE.size })
      return
    }
    if (button.id === 'appearanceThemeButton') {
      setMenuOpen(menu.hidden)
      return
    }
    if (button.classList.contains('wa-theme-option') && button.dataset.theme) {
      closeMenu(false)
      updateState({ theme: button.dataset.theme })
      themeButton.focus()
    }
  }

  document.addEventListener('pointerdown', event => {
    if (!menu || menu.hidden) return
    const element = event.target instanceof Element ? event.target : null
    if (!element || !element.closest('.wa-theme')) closeMenu(false)
  })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu && !menu.hidden) closeMenu(true)
  })

  function init(container) {
    if (!host) mount(container)
    else syncControls()
    queueResize()
    return api
  }

  const api = Object.freeze({ init, mount })
  window.ClassroomAppearance = api

  // Apply the saved root attributes before DOMContentLoaded so the first paint uses the user's theme.
  applyState()
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => init(), { once: true })
  } else {
    init()
  }
})()
