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

  window.__glUsageFetch = async () => {
    try {
      const json = await fetchUsageViaSignature();
      const info = findUsageInfo(json, 0);
      if (!info) throw new Error('no usage info');
      info.pools.sort((a, b) => (POOL_ORDER[a.type] ?? 9) - (POOL_ORDER[b.type] ?? 9));
      info.ts = Date.now();
      ipc('[usage] ok');
      if (window.GL && typeof window.GL.usage === 'function') {
        window.GL.usage(JSON.stringify(info));
      } else {
        window.__glUsageShow(info);
      }
      return info;
    } catch (e) {
      ipc('[usage] fetch failed: ' + String(e));
      if (window.GL && typeof window.GL.usageError === 'function') window.GL.usageError(String(e));
      return null;
    }
  };

  window.__glUsageShow = (data) => {
    try {
      const pools = (data && data.pools) || [];
      const esc = (s) =>
        String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      let host = document.getElementById('gemini-lite-usage-host');
      if (host) host.remove();
      host = document.createElement('div');
      host.id = 'gemini-lite-usage-host';
      host.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;';
      document.documentElement.appendChild(host);
      const sr = host.attachShadow({ mode: 'open' });
      const p2 = (n) => String(n).padStart(2, '0');
      const now = new Date();
      let rows = '';
      for (const p of pools) {
        const pct = Math.max(0, Math.min(100, Math.round((p.remaining || 0) * 100)));
        const label = POOL_LABELS[p.type] || p.type;
        let r = '';
        if (p.refresh) {
          const d = new Date(p.refresh);
          if (!isNaN(d.getTime())) {
            const hm = p2(d.getHours()) + ':' + p2(d.getMinutes());
            r = p.type === 'GXU_WEEKLY' ? p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + ' ' + hm : hm;
          }
        }
        const color = pct >= 50 ? '#188038' : pct >= 20 ? '#f29900' : '#d93025';
        rows +=
          '<div class="row"><span class="lbl">' + esc(label) + '</span><span class="pct">剩余 ' + pct + '%</span></div>' +
          '<div class="bar"><i style="width:' + pct + '%;background:' + color + '"></i></div>' +
          (r || p.credits
            ? '<div class="reset">' + (r ? '刷新时间 ' + r : '') + (r && p.credits ? ' · ' : '') + (p.credits ? '剩余额度 ' + esc(p.credits) : '') + '</div>'
            : '');
      }
      sr.innerHTML =
        '<style>' +
        '.card{width:280px;background:#fff;color:#202124;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.28);padding:14px 16px;font:13px/1.45 -apple-system,system-ui,sans-serif}' +
        '.hdr{display:flex;justify-content:space-between;align-items:center;font-size:15px}' +
        '.x{cursor:pointer;font-size:20px;line-height:1;color:#5f6368;padding:0 4px}' +
        '.upd{color:#5f6368;font-size:11px;margin:2px 0 8px}' +
        '.row{display:flex;justify-content:space-between;margin-top:8px}' +
        '.pct{font-weight:600}.bar{height:6px;background:#e8eaed;border-radius:3px;overflow:hidden;margin:4px 0 2px}' +
        '.bar i{display:block;height:100%;border-radius:3px}.reset{color:#5f6368;font-size:11px;margin-bottom:4px}' +
        '</style>' +
        '<div class="card"><div class="hdr"><b>用量限额</b><span class="x" id="uhx">×</span></div>' +
        '<div class="upd">更新于 ' + p2(now.getHours()) + ':' + p2(now.getMinutes()) + '</div>' + rows + '</div>';
      const x = sr.getElementById('uhx');
      if (x) x.onclick = () => host.remove();
    } catch (e) {
      ipc('[err] showUsage ' + String(e));
    }
  };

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
        if (window.GL && typeof window.GL.usage === 'function' && window.__glUsageFetch) {
          window.__glUsageFetch();
        }
      } catch (_) {}
    };
    setTimeout(autoUsage, 1200);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') autoUsage();
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
