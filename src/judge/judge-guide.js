(() => {
  const STEPS = [
    { id: 'home', href: '#home', label: '① 主页总览' },
    { id: 'today', href: '#today', label: '② 我的一天 ★打卡' },
    { id: 'reports', href: '#reports', label: '③ 学情报告' },
    { id: 'bank', href: '#practice?view=bank', label: '④ 80题库' },
    { id: 'week', href: '#week', label: '⑤ 周计划闭环' },
    { id: 'focus', href: '#focus', label: '⑥ 专注钟' },
    { id: 'growth', href: '#growth', label: '⑦ 成长足迹' },
    { id: 'zhihu-sim', action: 'open-zhihu-sim', label: '⑧ 知乎模拟 ★' },
  ];

  const TIPS = {
    home: '【主页总览】星空横幅内置「我的知乎」按钮，底部并排展示「我的知乎联动」「成长足迹」「我的收藏」三栏入口（仅走官方检索，不索取知乎密码/Cookie）；左侧导航栏边缘支持直接左右拖动调宽窄！',
    today: '【我的一天】顶部紧凑日期条 + 「✧ 今日打卡」按钮，今日任务清单与今日日程采用固定高度框内滚动，左右两列底部严格对齐。',
    reports: '【学习报告】上方为 4 格 KPI 与三列同排紧凑分析（趋势 / 分科投入 / 12周足迹）；「每日明细」与「✎ 写复盘 / 归档本期」均收作小按钮弹窗，下方全宽舒展「报告归档」便于精读。',
    bank: '【80 题库】关键词搜索自动高亮命中词（如搜「表达式」），且命中的专题仍支持点击标题随时展开或收起。',
    week: '【每周计划】周目标卡完整显示并支持点击看关联任务详情；「脚印」统计周目标达成数；点「去练习 ›」→「按知乎材料练习与复盘」→「模拟知乎帖子回放（无需密钥）」即可体验 4 条模拟知乎帖子与证据改写周计划！',
    focus: '【番茄专注钟】支持「关联学科」选择：选中带学科的任务时自动锁定任务学科，自由专注或选中无学科任务时可自由切换学科。',
    growth: '【成长足迹】「经验记录」收为右上角小按钮，点击弹窗查看全部 110 条成长流水。',
    phases: '【阶段目标】3 列横向阶段轴（01 夯实基础 → 02 专项攻克 → 03 跨情境迁移），点「查看明细」弹窗看任务清单。',
    settings: '【个人设置】4 个分类标签页（基础资料与节奏 / 外观与陪伴 / 声音与专注 / 存储与默认），双列一屏可览。',
    notes: '【方法笔记】已预置 3 篇带「知乎模拟出处」的示范摘记（控制变量、比例与分母、二分查找），支持筛选、搜索高亮与一键「用这份笔记出题」联动变式练习。',
  };

  const CLOSED_KEY = 'mengyanJudgePopupClosed';
  const WIDTH_KEY = 'mengyanSidebarWidth';
  const DEFAULT_SIDEBAR_W = 236;

  function clampWidth(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return DEFAULT_SIDEBAR_W;
    return Math.max(180, Math.min(340, Math.round(n)));
  }

  function applySidebarWidth(px, persist) {
    const w = clampWidth(px);
    document.documentElement.style.setProperty('--sidebar-w', w + 'px');
    if (persist) {
      try { localStorage.setItem(WIDTH_KEY, String(w)); } catch {}
    }
    return w;
  }

  function initSidebarResizer() {
    try {
      const saved = localStorage.getItem(WIDTH_KEY);
      if (saved) applySidebarWidth(saved, false);
      else applySidebarWidth(DEFAULT_SIDEBAR_W, false);
    } catch {
      applySidebarWidth(DEFAULT_SIDEBAR_W, false);
    }

    let dragging = null;
    document.addEventListener('pointerdown', e => {
      const handle = e.target?.closest?.('.judge-sidebar-resizer');
      if (!handle) return;
      e.preventDefault();
      const sidebar = document.querySelector('.sidebar');
      const startWidth = sidebar ? Math.round(sidebar.getBoundingClientRect().width) : DEFAULT_SIDEBAR_W;
      dragging = { startX: e.clientX, startWidth };
      document.body.classList.add('is-resizing-sidebar');
      try { handle.setPointerCapture?.(e.pointerId); } catch {}
    });

    document.addEventListener('pointermove', e => {
      if (!dragging) return;
      applySidebarWidth(dragging.startWidth + (e.clientX - dragging.startX), false);
    });

    const endDrag = () => {
      if (!dragging) return;
      const cur = document.documentElement.style.getPropertyValue('--sidebar-w').replace('px', '');
      applySidebarWidth(cur || dragging.startWidth, true);
      dragging = null;
      document.body.classList.remove('is-resizing-sidebar');
    };
    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);

    document.addEventListener('dblclick', e => {
      if (e.target?.closest?.('.judge-sidebar-resizer')) {
        applySidebarWidth(DEFAULT_SIDEBAR_W, true);
      }
    });
  }

  function currentKey() {
    const h = location.hash || '#home';
    if (h.startsWith('#today')) return 'today';
    if (h.startsWith('#reports')) return 'reports';
    if (h.startsWith('#week')) return 'week';
    if (h.startsWith('#phases')) return 'phases';
    if (h.startsWith('#focus')) return 'focus';
    if (h.startsWith('#growth')) return 'growth';
    if (h.startsWith('#settings')) return 'settings';
    if (h.startsWith('#practice')) {
      if (h.includes('planId=') || h.includes('taskId=')) return 'week';
      return h.includes('view=notes') ? 'notes' : 'bank';
    }
    return 'home';
  }

  function buildPopup() {
    if (document.getElementById('judge-guide-popup')) return;
    const oldBar = document.getElementById('judge-guide-bar');
    if (oldBar) oldBar.remove();
    const oldHud = document.getElementById('judge-guide-hud');
    if (oldHud) oldHud.remove();

    const card = document.createElement('aside');
    card.id = 'judge-guide-popup';
    card.className = 'judge-popup-card';
    card.setAttribute('aria-label', '评委体验导览浮窗');
    card.innerHTML = `
      <div class="judge-popup-head" id="judge-popup-drag">
        <div class="judge-popup-title">
          <span class="judge-badge">评委体验版</span>
          <strong>快速导览（可拖动 · 上层悬浮）</strong>
        </div>
        <button type="button" class="judge-popup-close" id="judge-popup-close">收起 ×</button>
      </div>
      <div class="judge-popup-body">
        <p class="judge-popup-loc">用真实作答证据自动改写下周计划的离线闭环系统（无需 API Key）</p>
        <div class="judge-popup-steps">
          ${STEPS.map(s => s.action ? `<button type="button" class="judge-step-btn judge-step-btn-zhihu" data-action="${s.action}">${s.label}</button>` : `<a class="judge-step-btn" data-step="${s.id}" href="${s.href}">${s.label}</a>`).join('')}
        </div>
        <p class="judge-popup-tip" id="judge-guide-tip"></p>
      </div>
    `;
    document.body.appendChild(card);

    function setPopupOpen(open) {
      card.hidden = !open;
      try { sessionStorage.setItem(CLOSED_KEY, open ? '0' : '1'); } catch {}
      const btn = document.getElementById('topbar-judge-btn');
      if (btn) btn.classList.toggle('is-active', open);
    }

    let startClosed = false;
    try { startClosed = sessionStorage.getItem(CLOSED_KEY) === '1'; } catch {}
    setPopupOpen(!startClosed);

    card.querySelector('#judge-popup-close').addEventListener('click', e => {
      e.stopPropagation();
      setPopupOpen(false);
    });

    card.addEventListener('click', e => {
      const actBtn = e.target?.closest?.('[data-action="open-zhihu-sim"]');
      if (actBtn) {
        e.preventDefault();
        setPopupOpen(false);
        window.dispatchEvent(new CustomEvent('judge-open-zhihu-sim'));
      }
    });

    window.addEventListener('judge-guide-toggle', () => {
      setPopupOpen(card.hidden);
    });

    // Make floating card draggable by its header bar
    const dragHead = card.querySelector('#judge-popup-drag');
    let popDrag = null;
    dragHead.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      const rect = card.getBoundingClientRect();
      card.style.left = rect.left + 'px';
      card.style.top = rect.top + 'px';
      card.style.right = 'auto';
      popDrag = { startX: e.clientX, startY: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
      try { dragHead.setPointerCapture?.(e.pointerId); } catch {}
    });
    dragHead.addEventListener('pointermove', e => {
      if (!popDrag) return;
      const nx = Math.max(8, Math.min(window.innerWidth - popDrag.w - 8, popDrag.left + (e.clientX - popDrag.startX)));
      const ny = Math.max(8, Math.min(window.innerHeight - popDrag.h - 8, popDrag.top + (e.clientY - popDrag.startY)));
      card.style.left = nx + 'px';
      card.style.top = ny + 'px';
    });
    const endPopDrag = () => { popDrag = null; };
    dragHead.addEventListener('pointerup', endPopDrag);
    dragHead.addEventListener('pointercancel', endPopDrag);

    syncPopup();
  }

  function syncPopup() {
    const card = document.getElementById('judge-guide-popup');
    if (!card) return;
    const key = currentKey();
    card.dataset.key = key;
    for (const btn of card.querySelectorAll('.judge-step-btn')) {
      btn.classList.toggle('is-active', btn.getAttribute('data-step') === key);
    }
    const tip = card.querySelector('#judge-guide-tip');
    if (tip) tip.textContent = TIPS[key] || TIPS.home;
    const topBtn = document.getElementById('topbar-judge-btn');
    if (topBtn) topBtn.classList.toggle('is-active', !card.hidden);
  }

  initSidebarResizer();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildPopup, { once: true });
  } else {
    buildPopup();
  }
  window.addEventListener('hashchange', () => requestAnimationFrame(syncPopup));
})();
