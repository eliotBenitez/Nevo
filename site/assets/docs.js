// Nevo documentation interactions: drawer, theme, scroll-spy, live examples, slash/hotkey filters, lightbox.
(() => {
  const navBtn = document.getElementById('nav-toggle')
  const sidebar = document.getElementById('sidebar')
  const scrim = document.getElementById('drawer-scrim')
  const sbLinks = [...document.querySelectorAll('.sb-link')]
  const tocLinks = [...document.querySelectorAll('.toc a')]

  function closeDrawer() {
    if (!sidebar || !navBtn) return
    sidebar.classList.remove('is-open')
    navBtn.setAttribute('aria-expanded', 'false')
    if (scrim) scrim.hidden = true
  }

  if (navBtn && sidebar) {
    navBtn.addEventListener('click', () => {
      const open = sidebar.classList.toggle('is-open')
      navBtn.setAttribute('aria-expanded', String(open))
      if (scrim) scrim.hidden = !open
    })
    if (scrim) scrim.addEventListener('click', closeDrawer)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sidebar.classList.contains('is-open')) closeDrawer()
    })
  }

  function setActiveNav(id) {
    sbLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === `#${id}`))
    tocLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === `#${id}`))
  }

  sbLinks.forEach((a) => a.addEventListener('click', () => {
    const id = (a.getAttribute('href') || '').replace('#', '')
    if (id) setActiveNav(id)
    closeDrawer()
  }))

  tocLinks.forEach((a) => a.addEventListener('click', () => {
    const id = (a.getAttribute('href') || '').replace('#', '')
    if (id) setActiveNav(id)
  }))

  // Scroll-spy via IntersectionObserver (no scroll event listener)
  const sections = [...document.querySelectorAll('.note-col section[id]')]
  const footer = document.querySelector('.doc-foot')
  if ('IntersectionObserver' in window && sections.length) {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          setActiveNav(entry.target.id)
          break
        }
      }
    }, { rootMargin: '-18% 0px -68% 0px', threshold: 0 })
    sections.forEach((sec) => io.observe(sec))

    if (footer) {
      const footIo = new IntersectionObserver((entries) => {
        if (entries[0]?.isIntersecting) setActiveNav(sections[sections.length - 1].id)
      }, { threshold: 0.2 })
      footIo.observe(footer)
    }
  }

  // Theme toggle with immediate visual flip & localStorage persistence
  const themeBtn = document.getElementById('theme-toggle')
  const themeLabel = document.getElementById('theme-label')
  const STORAGE_KEY = 'nevo-docs-theme'
  const LABELS = { auto: 'Тема: авто', light: 'Светлая', dark: 'Тёмная' }

  function applyTheme(mode) {
    if (mode === 'auto') {
      document.documentElement.removeAttribute('data-theme')
    } else {
      document.documentElement.setAttribute('data-theme', mode)
    }
    if (themeLabel) themeLabel.textContent = LABELS[mode] || LABELS.auto
  }

  let currentTheme = 'auto'
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'light' || saved === 'dark' || saved === 'auto') currentTheme = saved
  } catch { /* storage unavailable */ }
  applyTheme(currentTheme)

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      if (currentTheme === 'auto') {
        currentTheme = sysDark ? 'light' : 'dark'
      } else if (currentTheme === (sysDark ? 'light' : 'dark')) {
        currentTheme = sysDark ? 'dark' : 'light'
      } else {
        currentTheme = 'auto'
      }
      applyTheme(currentTheme)
      try { localStorage.setItem(STORAGE_KEY, currentTheme) } catch { /* ignore */ }
    })
  }

  // Raw / Rendered example switchers
  document.querySelectorAll('[data-ex]').forEach((card) => {
    const btns = [...card.querySelectorAll('[data-ex-mode]')]
    const rendered = card.querySelector('.ex-rendered')
    const raw = card.querySelector('.ex-raw')
    if (!rendered || !raw) return
    btns.forEach((btn) => btn.addEventListener('click', () => {
      const showRaw = btn.dataset.exMode === 'raw'
      btns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)))
      rendered.hidden = showRaw
      raw.hidden = !showRaw
    }))
  })

  // Copy buttons with fallback
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetId = btn.dataset.copy
      const target = targetId ? document.getElementById(targetId) : btn.closest('.example-card, .json-wrap')?.querySelector('pre')
      if (!target) return
      const text = target.textContent || ''
      const prev = btn.textContent
      let ok = false
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text)
          ok = true
        } catch { ok = false }
      }
      if (!ok) {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.append(ta)
        ta.select()
        try { ok = document.execCommand('copy') } catch { ok = false }
        ta.remove()
      }
      btn.textContent = ok ? 'Скопировано' : 'Не удалось'
      setTimeout(() => { btn.textContent = prev }, 1400)
    })
  })

  // Slash command catalog filter
  const slashFilter = document.getElementById('slash-filter')
  const slashCatBtns = [...document.querySelectorAll('[data-slash-cat]')]
  const slashItems = [...document.querySelectorAll('#slash-grid .slash-item')]
  const slashCount = document.getElementById('slash-count')
  const slashEmpty = document.getElementById('slash-empty')
  let activeSlashCat = 'popular'

  function applySlashFilter() {
    if (!slashFilter) return
    const q = slashFilter.value.trim().toLowerCase()
    let visible = 0
    slashItems.forEach((item) => {
      const catOk = q
        ? true
        : activeSlashCat === 'all' ||
          (activeSlashCat === 'popular'
            ? item.dataset.slashPopular === 'true'
            : item.dataset.slashCatItem === activeSlashCat)
      const textOk = !q || item.textContent.toLowerCase().includes(q)
      const show = catOk && textOk
      item.hidden = !show
      if (show) visible++
    })
    if (slashCount) slashCount.textContent = `Показано команд: ${visible} из ${slashItems.length}`
    if (slashEmpty) slashEmpty.hidden = visible > 0
  }

  slashCatBtns.forEach((btn) => btn.addEventListener('click', () => {
    activeSlashCat = btn.dataset.slashCat
    slashCatBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)))
    applySlashFilter()
  }))
  document.querySelector('[data-reset-slash]')?.addEventListener('click', () => {
    if (slashFilter) slashFilter.value = ''
    activeSlashCat = 'popular'
    slashCatBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.slashCat === 'popular')))
    applySlashFilter()
  })
  if (slashFilter) {
    slashFilter.addEventListener('input', applySlashFilter)
    applySlashFilter()
  }

  // Hotkeys filter + OS chord switcher
  const hkFilter = document.getElementById('hk-filter')
  const hkCatBtns = [...document.querySelectorAll('[data-hk-cat]')]
  const hkOsBtns = [...document.querySelectorAll('[data-hk-os]')]
  const hkItems = [...document.querySelectorAll('#hk-grid .slash-item')]
  const hkCount = document.getElementById('hk-count')
  const hkEmpty = document.getElementById('hk-empty')
  const hkKbds = [...document.querySelectorAll('#hk-grid kbd')]
  let activeHkCat = 'popular'

  hkKbds.forEach((el) => { el.dataset.winChord = el.textContent || '' })

  function formatMacChord(raw) {
    return raw
      .replace(/Ctrl\+/g, '⌘')
      .replace(/Alt\+/g, '⌥')
      .replace(/Shift\+/g, '⇧')
  }

  function applyHkFilter() {
    if (!hkFilter) return
    const q = hkFilter.value.trim().toLowerCase()
    let visible = 0
    hkItems.forEach((item) => {
      const catOk = q
        ? true
        : activeHkCat === 'all' ||
          (activeHkCat === 'popular'
            ? item.dataset.hkPopular === 'true'
            : item.dataset.hkCatItem === activeHkCat)
      const kbdEl = item.querySelector('kbd')
      const winChord = (kbdEl?.dataset.winChord || '').toLowerCase()
      const macChord = formatMacChord(kbdEl?.dataset.winChord || '').toLowerCase()
      const hay = `${item.textContent} ${winChord} ${macChord} cmd`.toLowerCase()
      const textOk = !q || hay.includes(q)
      const show = catOk && textOk
      item.hidden = !show
      if (show) visible++
    })
    if (hkCount) hkCount.textContent = `Показано сочетаний: ${visible} из ${hkItems.length}`
    if (hkEmpty) hkEmpty.hidden = visible > 0
  }

  hkCatBtns.forEach((btn) => btn.addEventListener('click', () => {
    activeHkCat = btn.dataset.hkCat
    hkCatBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)))
    applyHkFilter()
  }))
  document.querySelector('[data-reset-hk]')?.addEventListener('click', () => {
    if (hkFilter) hkFilter.value = ''
    activeHkCat = 'popular'
    hkCatBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.hkCat === 'popular')))
    applyHkFilter()
  })
  hkOsBtns.forEach((btn) => btn.addEventListener('click', () => {
    const isMac = btn.dataset.hkOs === 'mac'
    hkOsBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)))
    hkKbds.forEach((el) => {
      const raw = el.dataset.winChord || ''
      el.textContent = isMac ? formatMacChord(raw) : raw
    })
  }))
  if (hkFilter) {
    hkFilter.addEventListener('input', applyHkFilter)
    applyHkFilter()
  }

  // Screenshot Lightbox (<dialog>)
  const lightbox = document.getElementById('lightbox')
  const lbImg = document.getElementById('lb-img')
  const lbCap = document.getElementById('lb-cap')
  const lbClose = document.getElementById('lb-close')

  if (lightbox && lbImg && lbCap) {
    document.querySelectorAll('[data-shot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const img = btn.querySelector('img')
        if (!img) return
        lbImg.src = img.currentSrc || img.src
        lbImg.alt = img.alt
        lbCap.textContent = btn.dataset.caption || img.alt
        lightbox.showModal()
      })
    })
    if (lbClose) lbClose.addEventListener('click', () => lightbox.close())
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) lightbox.close()
    })
  }
})()
