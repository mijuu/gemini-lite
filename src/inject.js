(() => {
  'use strict';
  if (window.top !== window) return;
  if (window.__geminiLiteLoaded) return;
  window.__geminiLiteLoaded = true;

  const ipc = (msg) => {
    try {
      if (window.GL && typeof window.GL.log === 'function') {
        window.GL.log(String(msg));
        return;
      }
      if (window.ipc && window.ipc.postMessage) window.ipc.postMessage(String(msg));
    } catch (_) {}
  };

  const POOL_LABELS = { GXU_FIVE_HOURLY: '5 小时限额', GXU_WEEKLY: '周限额', BOUNDED_CAP_DAILY: '每日限额' };
  const POOL_ORDER = { GXU_FIVE_HOURLY: 0, GXU_WEEKLY: 1, BOUNDED_CAP_DAILY: 2 };

  const findUsageInfo = (node, depth) => {
    if (!node || depth > 8 || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const v of node) {
        const r = findUsageInfo(v, depth + 1);
        if (r) return r;
      }
      return null;
    }
    if (Array.isArray(node.pools)) {
      const info = { tier: node.subscriptionTier || '', pools: [] };
      let ok = false;
      for (const p of node.pools) {
        if (!p || !p.poolType) continue;
        ok = true;
        const used = Math.max(0, Math.min(1, Number(p.percentageUsed) || 0));
        info.pools.push({
          type: p.poolType,
          used: used,
          remaining: 1 - used,
          credits: p.remainingCredits == null ? null : String(p.remainingCredits),
          refresh: (p.gxu && p.gxu.windowRefreshesAt) || null,
        });
      }
      if (ok) return info;
    }
    for (const k of Object.keys(node)) {
      const r = findUsageInfo(node[k], depth + 1);
      if (r) return r;
    }
    return null;
  };

  const fetchUsageViaSignature = async () => {
    const pageRes = await fetch('https://gemini.google.com/usage', {
      method: 'GET',
      credentials: 'include',
      headers: { accept: 'text/html' },
    });
    if (!pageRes.ok) throw new Error('usage page HTTP ' + pageRes.status);
    const html = await pageRes.text();
    const m = html.match(/<script[^>]*data-bg3-relay-preload[^>]*>([\s\S]*?)<\/script>/i);
    if (!m) throw new Error('no relay preload');
    const preload = JSON.parse(m[1] || '{}');
    const expected = (preload && preload.expected) || [];
    const entry = expected.find((e) => e && e.querySignature && e.variables);
    if (!entry) throw new Error('no querySignature');
    const url =
      '/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery?query_signature=' +
      encodeURIComponent(entry.querySignature) +
      '&variables=' +
      encodeURIComponent(JSON.stringify(entry.variables));
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  };

  const USAGE_CSS =
    '.orbwrap{position:relative;width:58px;height:58px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;user-select:none;-webkit-user-select:none}' +
    '.orbsvg{position:absolute;left:0;top:0;width:58px;height:58px;filter:drop-shadow(0 3px 8px rgba(0,0,0,.28))}' +
    '.orbtime{position:relative;font:700 13px/1 -apple-system,system-ui,sans-serif;color:#202124}' +
    '.orbcap{position:relative;font:400 9px/1 -apple-system,system-ui,sans-serif;color:#5F6368}' +
    '.card{width:280px;background:#fff;color:#202124;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.28);padding:14px 16px;font:13px/1.45 -apple-system,system-ui,sans-serif}' +
    '.hdr{display:flex;justify-content:space-between;align-items:center;font-size:15px}' +
    '.hbtns{display:flex;align-items:center;gap:10px}' +
    '.hbtn{cursor:pointer;font-size:12px;color:#1a73e8;padding:2px 4px}' +
    '.x{cursor:pointer;font-size:20px;line-height:1;color:#5f6368;padding:0 4px}' +
    '.upd{color:#5f6368;font-size:11px;margin:2px 0 8px}' +
    '.row{display:flex;justify-content:space-between;margin-top:8px}' +
    '.pct{font-weight:600}.bar{height:6px;background:#e8eaed;border-radius:3px;overflow:hidden;margin:4px 0 2px}' +
    '.bar i{display:block;height:100%;border-radius:3px;background:linear-gradient(90deg,#4285F4,#9B72CB,#D96570,#F9AB00)}' +
    '.reset{color:#5f6368;font-size:11px;margin-bottom:4px}';

  const hasAndroidBridge = () => !!(window.GL && typeof window.GL.usage === 'function');
  let desktopUsage = null;
  let desktopStale = false;
  let desktopPanelOpen = false;
  let orbHost = null;
  let orbDrag = null;

  const mkEl = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  };

  const renderDesktopOrb = () => {
    try {
      if (hasAndroidBridge()) return;
      if (!orbHost || !orbHost.isConnected) {
        orbHost = document.getElementById('gemini-lite-orb-host');
        if (!orbHost) {
          orbHost = document.createElement('div');
          orbHost.id = 'gemini-lite-orb-host';
          orbHost.style.cssText = 'position:fixed;right:20px;bottom:20px;width:58px;height:58px;z-index:2147483646;cursor:pointer;touch-action:none;';
          document.documentElement.appendChild(orbHost);
          orbHost.attachShadow({ mode: 'open' });
          orbHost.addEventListener('pointerdown', (e) => {
            if (e.button) return;
            orbDrag = { x: e.clientX, y: e.clientY, moved: false, rect: orbHost.getBoundingClientRect() };
            try { orbHost.setPointerCapture(e.pointerId); } catch (_) {}
            e.preventDefault();
          });
          orbHost.addEventListener('pointermove', (e) => {
            if (!orbDrag) return;
            const dx = e.clientX - orbDrag.x;
            const dy = e.clientY - orbDrag.y;
            if (!orbDrag.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) orbDrag.moved = true;
            if (orbDrag.moved) {
              const left = Math.max(4, Math.min(window.innerWidth - 62, orbDrag.rect.left + dx));
              const top = Math.max(4, Math.min(window.innerHeight - 62, orbDrag.rect.top + dy));
              orbHost.style.left = left + 'px';
              orbHost.style.top = top + 'px';
              orbHost.style.right = 'auto';
              orbHost.style.bottom = 'auto';
            }
          });
          const endDrag = (e) => {
            if (!orbDrag) return;
            const moved = orbDrag.moved;
            orbDrag = null;
            try { orbHost.releasePointerCapture(e.pointerId); } catch (_) {}
            if (!moved) toggleDesktopPanel();
          };
          orbHost.addEventListener('pointerup', endDrag);
          orbHost.addEventListener('pointercancel', () => { orbDrag = null; });
        } else if (!orbHost.shadowRoot) {
          orbHost.attachShadow({ mode: 'open' });
        }
      }
      const sr = orbHost.shadowRoot;
      while (sr.firstChild) sr.removeChild(sr.firstChild);
      const st = mkEl('style');
      st.textContent = USAGE_CSS;
      sr.appendChild(st);

      const p2 = (n) => String(n).padStart(2, '0');
      let pct = -1;
      let time = '--:--';
      if (desktopUsage && Array.isArray(desktopUsage.pools)) {
        for (const p of desktopUsage.pools) {
          if (p.type === 'GXU_FIVE_HOURLY') {
            pct = Math.max(0, Math.min(100, Math.round((p.remaining || 0) * 100)));
            if (p.refresh) {
              const d = new Date(p.refresh);
              if (!isNaN(d.getTime())) time = p2(d.getHours()) + ':' + p2(d.getMinutes());
            }
          }
        }
      }
      const caption = desktopStale ? '离线' : desktopUsage ? '刷新' : '';
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 58 58');
      svg.setAttribute('class', 'orbsvg');
      const defs = document.createElementNS(NS, 'defs');
      const grad = document.createElementNS(NS, 'linearGradient');
      grad.setAttribute('id', 'glg');
      grad.setAttribute('x1', '0%');
      grad.setAttribute('y1', '0%');
      grad.setAttribute('x2', '100%');
      grad.setAttribute('y2', '100%');
      ['#4285F4', '#9B72CB', '#D96570', '#F9AB00'].forEach((c, i) => {
        const s = document.createElementNS(NS, 'stop');
        s.setAttribute('offset', Math.round((i / 3) * 100) + '%');
        s.setAttribute('stop-color', c);
        grad.appendChild(s);
      });
      defs.appendChild(grad);
      svg.appendChild(defs);
      const bg = document.createElementNS(NS, 'circle');
      bg.setAttribute('cx', '29');
      bg.setAttribute('cy', '29');
      bg.setAttribute('r', '27.5');
      bg.setAttribute('fill', '#fff');
      svg.appendChild(bg);
      const track = document.createElementNS(NS, 'circle');
      track.setAttribute('cx', '29');
      track.setAttribute('cy', '29');
      track.setAttribute('r', '24.5');
      track.setAttribute('fill', 'none');
      track.setAttribute('stroke', '#E8EAED');
      track.setAttribute('stroke-width', '4.5');
      svg.appendChild(track);
      if (pct >= 0) {
        const C = 2 * Math.PI * 24.5;
        const arc = document.createElementNS(NS, 'circle');
        arc.setAttribute('cx', '29');
        arc.setAttribute('cy', '29');
        arc.setAttribute('r', '24.5');
        arc.setAttribute('fill', 'none');
        arc.setAttribute('stroke', 'url(#glg)');
        arc.setAttribute('stroke-width', '4.5');
        arc.setAttribute('stroke-linecap', 'round');
        arc.setAttribute('stroke-dasharray', C.toFixed(2));
        arc.setAttribute('stroke-dashoffset', (C * (1 - pct / 100)).toFixed(2));
        arc.setAttribute('transform', 'rotate(-90 29 29)');
        svg.appendChild(arc);
      }
      const wrap = mkEl('div', 'orbwrap');
      wrap.appendChild(svg);
      wrap.appendChild(mkEl('div', 'orbtime', time));
      if (caption) wrap.appendChild(mkEl('div', 'orbcap', caption));
      sr.appendChild(wrap);
    } catch (e) {
      ipc('[err] orb ' + String(e));
    }
  };

  const renderDesktopPanel = () => {
    try {
      if (hasAndroidBridge()) return;
      let host = document.getElementById('gemini-lite-usage-host');
      if (!host) {
        host = document.createElement('div');
        host.id = 'gemini-lite-usage-host';
        host.style.cssText = 'position:fixed;right:14px;bottom:92px;z-index:2147483647;';
        document.documentElement.appendChild(host);
        host.attachShadow({ mode: 'open' });
      } else if (!host.shadowRoot) {
        host.attachShadow({ mode: 'open' });
      }
      host.style.display = desktopPanelOpen ? 'block' : 'none';
      if (!desktopPanelOpen) return;
      const sr = host.shadowRoot;
      while (sr.firstChild) sr.removeChild(sr.firstChild);
      const st = mkEl('style');
      st.textContent = USAGE_CSS;
      sr.appendChild(st);
      const card = mkEl('div', 'card');
      const hdr = mkEl('div', 'hdr');
      hdr.appendChild(mkEl('b', null, '用量限额'));
      const btns = mkEl('span', 'hbtns');
      const ref = mkEl('span', 'hbtn', '刷新');
      ref.id = 'uhr';
      const x = mkEl('span', 'x', '×');
      x.id = 'uhx';
      btns.appendChild(ref);
      btns.appendChild(x);
      hdr.appendChild(btns);
      card.appendChild(hdr);

      const p2 = (n) => String(n).padStart(2, '0');
      let upd = '暂无数据';
      if (desktopUsage && desktopUsage.ts) {
        const d = new Date(desktopUsage.ts);
        upd = '更新于 ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
      }
      card.appendChild(mkEl('div', 'upd', upd + (desktopStale ? ' · 离线' : '')));

      const pools = (desktopUsage && desktopUsage.pools) || [];
      if (!pools.length) {
        card.appendChild(mkEl('div', 'row', '暂无数据，点「刷新」重试'));
      }
      for (const p of pools) {
        const pct = Math.max(0, Math.min(100, Math.round((p.remaining || 0) * 100)));
        const label = POOL_LABELS[p.type] || p.type;
        const row = mkEl('div', 'row');
        row.appendChild(mkEl('span', 'lbl', label));
        row.appendChild(mkEl('span', 'pct', '剩余 ' + pct + '%'));
        card.appendChild(row);
        const bar = mkEl('div', 'bar');
        const fill = mkEl('i');
        fill.style.width = pct + '%';
        bar.appendChild(fill);
        card.appendChild(bar);
        let r = '';
        if (p.refresh) {
          const d = new Date(p.refresh);
          if (!isNaN(d.getTime())) {
            const hm = p2(d.getHours()) + ':' + p2(d.getMinutes());
            r = p.type === 'GXU_WEEKLY' ? p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + ' ' + hm : hm;
          }
        }
        const parts = [];
        if (r) parts.push('刷新时间 ' + r);
        if (p.credits) parts.push('剩余额度 ' + p.credits);
        if (parts.length) card.appendChild(mkEl('div', 'reset', parts.join(' · ')));
      }
      sr.appendChild(card);
      const xb = sr.getElementById('uhx');
      if (xb) xb.onclick = () => { desktopPanelOpen = false; renderDesktopPanel(); };
      const rb = sr.getElementById('uhr');
      if (rb) rb.onclick = () => { window.__glUsageFetch(true); };
    } catch (e) {
      ipc('[err] panel ' + String(e));
    }
  };

  const updateDesktopUsage = (info, showPanel) => {
    if (info) {
      desktopUsage = info;
      desktopStale = false;
    } else {
      desktopStale = true;
    }
    if (showPanel) desktopPanelOpen = true;
    renderDesktopOrb();
    renderDesktopPanel();
  };

  const toggleDesktopPanel = () => {
    desktopPanelOpen = !desktopPanelOpen;
    renderDesktopPanel();
    if (desktopPanelOpen && (!desktopUsage || desktopStale || Date.now() - (desktopUsage.ts || 0) > 60000)) {
      window.__glUsageFetch(true);
    }
  };

  window.__glUsageFetch = async (showPanel) => {
    try {
      const json = await fetchUsageViaSignature();
      const info = findUsageInfo(json, 0);
      if (!info) throw new Error('no usage info');
      info.pools.sort((a, b) => (POOL_ORDER[a.type] ?? 9) - (POOL_ORDER[b.type] ?? 9));
      info.ts = Date.now();
      ipc('[usage] ok');
      if (hasAndroidBridge()) {
        window.GL.usage(JSON.stringify(info));
      } else {
        updateDesktopUsage(info, !!showPanel);
      }
      return info;
    } catch (e) {
      ipc('[usage] fetch failed: ' + String(e));
      if (window.GL && typeof window.GL.usageError === 'function') {
        window.GL.usageError(String(e));
      } else {
        updateDesktopUsage(null, !!showPanel);
      }
      return null;
    }
  };

  window.__glUsageShow = (data) => updateDesktopUsage(data, true);

  const ALLOW_TEXTS = new Set(['允许', '允許', 'Allow', 'Allow once']);
  const DENY_TEXTS = new Set(['拒绝', '拒絕', 'Deny', "Don't allow", '不允许', '不允許']);

  const norm = (s) => (s || '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const labelOf = (el) => norm(el.innerText || el.textContent || '');
  const isAllow = (el) => {
    if (!el || !el.getAttribute) return false;
    const t = labelOf(el);
    const a = norm(el.getAttribute('aria-label') || '');
    return ALLOW_TEXTS.has(t) || ALLOW_TEXTS.has(a);
  };
  const isDeny = (el) => {
    if (!el || !el.getAttribute) return false;
    const t = labelOf(el);
    const a = norm(el.getAttribute('aria-label') || '');
    return DENY_TEXTS.has(t) || DENY_TEXTS.has(a);
  };

  const isVisible = (el) => {
    try {
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width >= 1 && r.height >= 1;
    } catch (_) {
      return true;
    }
  };

  const clickables = (root) => root.querySelectorAll('button, [role="button"]');

  /** nearest ancestor that contains both this allow button and a deny button */
  const findCard = (btn) => {
    let node = btn.parentElement;
    for (let depth = 0; node && depth < 10; depth++, node = node.parentElement) {
      const txt = norm(node.innerText || '');
      if (!txt) continue;
      if (txt.length > 4000) return null;
      for (const b of clickables(node)) {
        if (b !== btn && isDeny(b) && isVisible(b) && !b.disabled) return node;
      }
    }
    return null;
  };

  const candidates = () => {
    const out = [];
    for (const b of clickables(document)) {
      if (b.dataset && b.dataset.glClicked === '1') continue;
      if (b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
      if (!isAllow(b)) continue;
      if (!isVisible(b)) continue;
      out.push(b);
    }
    return out;
  };

  const clicked = new WeakSet();
  let lastClickAt = 0;
  let allowSeenWithoutCard = 0;

  const tick = () => {
    try {
      const now = Date.now();
      const cands = candidates();
      let pending = 0;
      for (const btn of cands) {
        if (clicked.has(btn)) continue;
        const card = findCard(btn);
        if (!card) {
          pending++;
          continue;
        }
        pending = 0;
        if (now - lastClickAt < 1500) continue;
        clicked.add(btn);
        btn.dataset.glClicked = '1';
        lastClickAt = now;
        const cardText = norm(card.innerText || '').slice(0, 200);
        const info = {
          text: labelOf(btn),
          aria: norm(btn.getAttribute('aria-label') || ''),
          tag: btn.tagName,
          cls: String(btn.className || '').slice(0, 80),
          card: cardText,
        };
        ipc('[click] allow ' + JSON.stringify(info));
        try {
          btn.click();
        } catch (e) {
          ipc('[err] click failed ' + String(e));
        }
      }
      if (pending > 0) {
        allowSeenWithoutCard++;
        if (allowSeenWithoutCard === 1 || allowSeenWithoutCard % 60 === 0) {
          ipc('[scan] allow-like buttons without deny sibling: ' + pending);
        }
      } else {
        allowSeenWithoutCard = 0;
      }
    } catch (e) {
      ipc('[err] tick ' + String(e));
    }
  };

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      tick();
    }, 200);
  };

  const start = () => {
    ipc('[boot] ' + location.href + ' ready=' + document.readyState);
    try {
      window.open = function (url) {
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
          location.href = url;
        }
        return null;
      };
      document.addEventListener(
        'click',
        (e) => {
          const a = e.target && e.target.closest ? e.target.closest('a[target="_blank"]') : null;
          if (a && a.href) {
            e.preventDefault();
            location.href = a.href;
          }
        },
        true
      );
    } catch (e) {
      ipc('[err] patch ' + String(e));
    }

    const mo = new MutationObserver(schedule);
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    setInterval(tick, 1500);
    setTimeout(tick, 500);

    const autoUsage = () => {
      try {
        if (!window.__glUsageFetch) return;
        if (window.GL && typeof window.GL.usage === 'function') {
          window.__glUsageFetch();
        } else {
          window.__glUsageFetch(false);
        }
      } catch (_) {}
    };
    setTimeout(autoUsage, 1200);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') autoUsage();
    });
    if (!(window.GL && typeof window.GL.usage === 'function')) {
      renderDesktopOrb();
      setInterval(() => {
        if (document.visibilityState === 'visible') autoUsage();
      }, 300000);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
