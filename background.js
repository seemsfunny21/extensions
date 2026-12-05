"use strict";
// The debugger permission is used ONLY for user-started Facebook Love clicks and Story navigation.
// No network interception, cookies, or stored credentials. DOM inspection is limited to target validation.
const sessions = new Set();
const storySessions = new Set();
const queues = new Map();
const idleTimers = new Map();
const IDLE_DETACH_MS = 7000;

function cancelIdleDetach(tabId) {
  const timer = idleTimers.get(tabId);
  if (timer !== undefined) {
    clearTimeout(timer);
    idleTimers.delete(tabId);
  }
}

chrome.debugger.onDetach.addListener(source => {
  if (source.tabId != null) {
    cancelIdleDetach(source.tabId);
    sessions.delete(source.tabId);
    storySessions.delete(source.tabId);
  }
});

async function ensureAttached(tabId) {
  if (sessions.has(tabId)) return;
  await chrome.debugger.attach({ tabId }, "1.3");
  sessions.add(tabId);
}

async function detach(tabId) {
  cancelIdleDetach(tabId);
  storySessions.delete(tabId);
  if (!sessions.has(tabId)) return;
  sessions.delete(tabId);
  try { await chrome.debugger.detach({ tabId }); } catch (_) {}
}

// Briefly keep the SAME debugger attachment between nearby Love attempts.
// The Chrome debugging banner cannot be hidden, but this avoids repeatedly
// attaching/detaching for every reaction. It detaches after inactivity.
function scheduleIdleDetach(tabId) {
  cancelIdleDetach(tabId);
  if (!sessions.has(tabId) || storySessions.has(tabId)) return;
  idleTimers.set(tabId, setTimeout(() => {
    idleTimers.delete(tabId);
    // Serialized work owns the session if a command arrived in the meantime.
    if (!queues.has(tabId)) void detach(tabId);
    else scheduleIdleDetach(tabId);
  }, IDLE_DETACH_MS));
}

// A CDP DOM hit-test provides a second independent safeguard against a stale
// coordinate that would otherwise click a profile link when the feed shifts.
async function coordinateMatches(tabId, x, y, which, identity) {
  const source = { tabId };
  // The content script tags the precise post button and its popup Love button
  // with a short-lived random ID. DOM attributes are shared with the page's
  // main execution world, so CDP can verify them independently.
  const expression = `(() => {
    const el = document.elementFromPoint(${x}, ${y});
    if (!el || el.closest('#social-like-panel-3in1')) return false;
    const action = el.closest('[role="button"],button');
    if (!action) return false;
    const label = (action.getAttribute('aria-label') ||
      action.querySelector('svg[aria-label]')?.getAttribute('aria-label') ||
      action.querySelector('svg[title]')?.getAttribute('title') ||
      action.querySelector('img[alt]')?.getAttribute('alt') ||
      action.getAttribute('title') || action.getAttribute('data-tooltip-content') || '').trim();
    const identity = ${JSON.stringify(identity)};
    const hitIcon = el.closest('svg[aria-label],svg[title],img[alt]');
    const hitIconLabel = hitIcon ? (hitIcon.getAttribute('aria-label') ||
      hitIcon.getAttribute('title') || hitIcon.getAttribute('alt') || '') : '';
    if (${JSON.stringify(which)} === 'storyLove') {
      // v2.9: the visual hit may be a canvas, SVG child or an unlabelled
      // inner button. Verify the precisely tagged Love control and icon,
      // instead of assuming the nearest role=button is the tagged one.
      const path = location.pathname;
      if (!(/^\\/stories\\//i.test(path) || /^\\/story\\.php$/i.test(path))) return false;
      const marked = el.closest('[data-social-like-fb-story-id]');
      if (!marked || marked.getAttribute('data-social-like-fb-story-id') !== identity ||
          !marked.matches('button,[role="button"]') ||
          marked.closest('#social-like-panel-3in1,article,[data-ad-rendering-role="like_button"]') ||
          marked.matches('[disabled],[aria-disabled="true"]')) return false;
      const icon = document.querySelector('[data-social-like-fb-story-icon-id="' + identity + '"]');
      if (!icon || !marked.contains(icon)) return false;
      const ir = icon.getBoundingClientRect(), br = marked.getBoundingClientRect();
      if (ir.width < 8 || ir.height < 8 || ir.width > 130 || ir.height > 130 ||
          br.width < 8 || br.height < 8 ||
          ${x} < ir.left || ${x} > ir.right || ${y} < ir.top || ${y} > ir.bottom ||
          ${x} < br.left || ${x} > br.right || ${y} < br.top || ${y} > br.bottom ||
          ${y} < window.innerHeight * .52) return false;
      const iconLabel = (icon.getAttribute('aria-label') || icon.getAttribute('title') ||
        icon.getAttribute('alt') || icon.getAttribute('data-tooltip-content') || '').trim();
      const love = /^(love|αγάπη|τέλειο|καρδιά|❤️|♥|send love|react with love|αποστολή αγάπης)$/i;
      if (!love.test(label) && !love.test(iconLabel)) return false;
      // Never click a profile/link, editor or another action layered in Love.
      if (el.closest('a,[role="link"],input,textarea,[contenteditable="true"]')) return false;
      const innerButton = el.closest('[role="button"],button');
      if (innerButton && innerButton !== marked) {
        const innerLabel = (innerButton.getAttribute('aria-label') ||
          innerButton.getAttribute('title') || '').trim();
        if (!love.test(innerLabel) &&
            !(love.test(iconLabel) && (icon === el || icon.contains(el)))) return false;
      }
      return true;
    }
    if (${JSON.stringify(which)} === 'love') {
      return action.getAttribute('data-social-like-love-id') === identity &&
        label === 'Love' && !!action.closest('[role="toolbar"]') &&
        action.getBoundingClientRect().width >= 20;
    }
    // Unlike v1.6, Facebook's Friends feed does not always wrap posts with
    // role=article / FeedUnit. The exact DOM identity protects this click.
    return action.getAttribute('data-social-like-source-id') === identity &&
      !action.closest('[role="toolbar"],[role="dialog"]') &&
      (/^React with Like to\\b/i.test(label) ||
        /^(Like|Like this post|μου αρέσει|μ' αρέσει)$/i.test(label));
  })()`;
  const out = await chrome.debugger.sendCommand(source, 'Runtime.evaluate', {
    expression, returnByValue: true, silent: true
  });
  return out?.result?.value === true && !out.exceptionDetails;
}

// Resolve a Facebook Story Love pointer position from the live, uniquely tagged
// DOM element. Never reuse a coordinate captured before a hover animation.
async function resolveStoryLovePoint(tabId, identity) {
  const expression = `(() => {
    const id = ${JSON.stringify(identity)};
    if (!(/^\\/stories\\//i.test(location.pathname) || /^\\/story\\.php$/i.test(location.pathname))) return null;
    const button = document.querySelector('[data-social-like-fb-story-id="' + id + '"]');
    const icon = document.querySelector('[data-social-like-fb-story-icon-id="' + id + '"]');
    if (!button || !icon || !button.contains(icon) ||
        !button.matches('button,[role="button"]') ||
        button.closest('#social-like-panel-3in1,article,[data-ad-rendering-role="like_button"]') ||
        button.matches('[disabled],[aria-disabled="true"]')) return null;
    const text = el => (el.getAttribute('aria-label') || el.getAttribute('title') ||
      el.getAttribute('alt') || el.getAttribute('data-tooltip-content') || '').trim();
    const isLove = /^(love|αγάπη|τέλειο|καρδιά|❤️|♥|send love|react with love|αποστολή αγάπης)$/i;
    if (!isLove.test(text(button)) && !isLove.test(text(icon))) return null;
    const ir = icon.getBoundingClientRect(), br = button.getBoundingClientRect();
    if (ir.width < 8 || ir.height < 8 || ir.width > 130 || ir.height > 130 ||
        br.width < 8 || br.height < 8) return null;
    const positions = [[.5,.5],[.4,.5],[.6,.5],[.5,.4],[.5,.6]];
    for (const [fx,fy] of positions) {
      const x = ir.left + ir.width * fx, y = ir.top + ir.height * fy;
      if (x < 3 || x > innerWidth - 3 || y < innerHeight * .52 || y > innerHeight - 3 ||
          x < br.left || x > br.right || y < br.top || y > br.bottom) continue;
      const hit = document.elementFromPoint(x,y);
      if (!hit || (hit !== button && !button.contains(hit)) ||
          hit.closest('#social-like-panel-3in1,a,[role="link"],input,textarea,[contenteditable="true"]')) continue;
      const inner = hit.closest('button,[role="button"]');
      if (inner && inner !== button && !isLove.test(text(inner)) &&
          !(icon === hit || icon.contains(hit))) continue;
      return {x,y};
    }
    return null;
  })()`;
  const result = await chrome.debugger.sendCommand({tabId}, 'Runtime.evaluate', {
    expression, returnByValue: true, silent: true
  });
  const value = result?.result?.value;
  return !result?.exceptionDetails && Number.isFinite(value?.x) && Number.isFinite(value?.y) ? value : null;
}

async function clickStoryLove(tabId, identity) {
  const source = {tabId};
  let point = await resolveStoryLovePoint(tabId, identity);
  if (!point) throw new Error('Η καρδούλα δεν έχει ασφαλές, ορατό σημείο. Δεν έγινε κλικ.');
  // The first pointer move may enlarge/shift a Facebook Story icon.
  for (let i=0; i<4; i++) {
    await chrome.debugger.sendCommand(source, 'Input.dispatchMouseEvent', {
      type:'mouseMoved', x:point.x, y:point.y, button:'none', buttons:0
    });
    await new Promise(r=>setTimeout(r, 75));
    const next = await resolveStoryLovePoint(tabId, identity);
    if (!next) throw new Error('Η καρδούλα καλύφθηκε ή εξαφανίστηκε. Δεν έγινε κλικ.');
    if (Math.hypot(next.x-point.x, next.y-point.y)<1.5) {
      const verified = await resolveStoryLovePoint(tabId, identity);
      if (!verified || Math.hypot(verified.x-next.x, verified.y-next.y)>1.5) {
        point = verified || next;
        continue;
      }
      // Independent hit-test immediately before mousePressed.
      if (!await coordinateMatches(tabId, verified.x, verified.y, 'storyLove', identity)) {
        throw new Error('Ο τελικός έλεγχος Love απέτυχε. Δεν έγινε κλικ.');
      }
      // Verification occurs immediately before mousePressed; never guess x/y.
      let pressed=false;
      try {
        await chrome.debugger.sendCommand(source,'Input.dispatchMouseEvent', {
          type:'mousePressed',x:verified.x,y:verified.y,button:'left',buttons:1,clickCount:1
        });
        pressed=true;
      } finally {
        if (pressed) await chrome.debugger.sendCommand(source,'Input.dispatchMouseEvent', {
          type:'mouseReleased',x:verified.x,y:verified.y,button:'left',buttons:0,clickCount:1
        });
      }
      return;
    }
    point = next;
  }
  throw new Error('Η θέση της καρδούλας δεν σταθεροποιήθηκε. Δεν έγινε κλικ.');
}

// Keep this predicate identical to content.js nextLabel. It is serialized into the page.
function nextLabel(el) {
      const referenced=(el.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean)
        .map(id=>document.getElementById(id)?.textContent||'').join(' ');
      return [el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-tooltip-content'),
        referenced,el.matches('svg')?el.querySelector('title')?.textContent:'',el.getAttribute('alt')]
        .filter(Boolean).some(s=>/^(?:next(?: (?:story|stories|photo|video|card|item|slide|story card|story item))?|forward|go to (?:the )?next (?:story|photo|card|slide)|(?:επόμενο|επόμενη|επόμενες)(?: (?:ιστορία|ιστορίες|φωτογραφία|βίντεο|κάρτα|στοιχείο))?|μετάβαση στην επόμενη ιστορία)$/iu.test(s.trim().replace(/\s+/g,' ')));
    }

// Navigation is a separate single, verified click. No coordinate guessing.
async function clickStoryNext(tabId, identity) {
  const expression = `(() => {
    if (!(/^\\/stories\\//i.test(location.pathname) || /^\\/story\\.php$/i.test(location.pathname))) return {error:"N01: εκτός προβολής ιστοριών"};
    const id=${JSON.stringify(identity)};
    const button=document.querySelector('[data-social-like-fb-next-id="'+id+'"]');
    if (!button) return {error:"N02: χάθηκε η σήμανση του Next"};
    if (!button.matches('button,[role="button"]')) return {error:"N03: δεν είναι κουμπί"};
    if (button.getAttribute('data-social-like-fb-next-url')!==location.href) return {error:"N04: άλλαξε το URL"};
    if (button.closest('#social-like-panel-3in1,article,a,[role="link"],[hidden],[inert],[aria-hidden="true"]')) return {error:"N05: μη επιτρεπτός γονέας"};
    if (button.matches('[disabled],[aria-disabled="true"]')) return {error:"N06: ανενεργό Next"};
    // Independently recompute the same semantic label, including referenced
    // accessible text and SVG titles; never accept an unrelated nested button.
    const nextLabel=${nextLabel.toString()};
    const names=[button,...button.querySelectorAll('button,[role="button"],svg[aria-label],svg[title],svg:has(title),[data-tooltip-content],[aria-labelledby],img[alt]')];
    if (!names.some(el=>el.closest('button,[role="button"]')===button && nextLabel(el))) return {error:"N07: δεν ταιριάζει η ετικέτα Next"};
    const r=button.getBoundingClientRect();
    const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
    if (r.width<8 || r.height<8 || r.width>130 || r.height>130 ||
        r.left<0 || r.right>innerWidth || r.top<0 || r.bottom>innerHeight ||
        y<innerHeight*.18 || y>innerHeight*.82) return {error:"N08: εκτός ορίων ή μέγεθος κουμπιού"};
    const hit=document.elementFromPoint(x,y);
    if (!hit || hit.closest('#social-like-panel-3in1,a,[role="link"],input,textarea,[contenteditable="true"]')) return {error:"N09: μη ασφαλές στοιχείο στο κέντρο"};
    const actual=hit.closest('button,[role="button"]');
    if (actual!==button) {
      // Facebook wraps the labelled button and a decorative overlay in an
      // outer role=button. Accept only that exact overlay of this control.
      const outer=button.parentElement?.closest('button,[role="button"]');
      const overlay=hit.closest('[role="none"][data-visualcompletion="ignore"]');
      if (!outer || actual!==outer || !overlay || overlay.contains(button) ||
          overlay.parentElement!==button.parentElement || !outer.contains(overlay) ||
          outer.matches('[disabled],[aria-disabled="true"]')) return {error:"N10: επικάλυψη ή διαφορετικό κουμπί"};
      const o=overlay.getBoundingClientRect();
      if (Math.abs(o.left-r.left)>8 || Math.abs(o.top-r.top)>8 ||
          Math.abs(o.right-r.right)>8 || Math.abs(o.bottom-r.bottom)>8) return {error:"N11: διαφορετικά όρια επικάλυψης"};
      // Do not accept a wrapper that also contains other actionable controls.
      if ([...outer.querySelectorAll('button,[role="button"],a,[role="link"],input,textarea')]
          .some(el=>el!==button && !button.contains(el))) return {error:"N12: πολλαπλά κουμπιά στον γονέα"};
    }
    return {x,y};
  })()`;
  const source={tabId};
  async function point() {
    const result=await chrome.debugger.sendCommand(source,'Runtime.evaluate',{expression,returnByValue:true,silent:true});
    const p=result?.result?.value;
    if (result?.exceptionDetails) return {error:'N13: σφάλμα Runtime.evaluate'};
    if (p?.error) return p;
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return {error:'N14: δεν επιστράφηκαν συντεταγμένες'};
    return p;
  }
  // v3.6: do not generate a separate hover on navigation controls.
  // Hover can replace the labelled element or introduce an overlay even when
  // its visible coordinates do not change. Revalidate immediately before input.
  const first=await point();
  if (first.error) throw new Error('v4.1 A '+first.error);
  const p=await point();
  if (p.error) throw new Error('v4.1 B '+p.error);
  if (Math.hypot(p.x-first.x,p.y-first.y)>2) throw new Error('v4.1 N15: μετατόπιση '+Math.hypot(p.x-first.x,p.y-first.y).toFixed(1)+' px');
  let pressed=false;
  try {
    await chrome.debugger.sendCommand(source,'Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1});
    pressed=true;
  } finally {
    if (pressed) await chrome.debugger.sendCommand(source,'Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',buttons:0,clickCount:1});
  }
}

async function mouse(tabId, msg) {
  // v3.1: attach before the content script finds/tags the Story control.
  if (msg.action === 'prepareStory') {
    cancelIdleDetach(tabId);
    await ensureAttached(tabId);
    storySessions.add(tabId);
    // Allow Chrome's debugging banner and the resulting viewport reflow to settle.
    await new Promise(r => setTimeout(r, 650));
    if (!sessions.has(tabId) || !storySessions.has(tabId)) {
      throw new Error('Ο Debugger αποσυνδέθηκε. Πάτησε ξανά Start.');
    }
    return;
  }
  if (msg.action === 'release') {
    scheduleIdleDetach(tabId);
    return;
  }
  if (msg.action === 'releaseNow') {
    await detach(tabId);
    return;
  }
  cancelIdleDetach(tabId);
  if (!['hoverLike', 'move', 'click', 'storyLove', 'storyNext'].includes(msg.action) ||
      (!['storyLove','storyNext'].includes(msg.action) && (!Number.isFinite(msg.x) || !Number.isFinite(msg.y) ||
      msg.x < 0 || msg.y < 0 || msg.x > 15000 || msg.y > 15000))) {
    throw new Error('Μη έγκυρες συντεταγμένες ποντικιού');
  }
  if (msg.action !== 'move' &&
      (!/^[a-zA-Z0-9_-]{8,64}$/.test(msg.identity || ''))) {
    throw new Error('Λείπει η ταυτότητα του κουμπιού');
  }
  if (msg.action === 'storyLove' || msg.action === 'storyNext') {
    // Never silently reattach after the content script has selected its target.
    if (!sessions.has(tabId) || !storySessions.has(tabId)) {
      throw new Error('Ο Debugger αποσυνδέθηκε. Δεν έγινε κλικ.');
    }
    if (msg.action === 'storyNext') await clickStoryNext(tabId,msg.identity);
    else await clickStoryLove(tabId, msg.identity);
    return;
  }
  await ensureAttached(tabId);
  const source = { tabId };
  const x = msg.x, y = msg.y;
  if (msg.action === 'hoverLike') {
    if (!await coordinateMatches(tabId, x, y, 'like', msg.identity)) {
      throw new Error('Το χεράκι μετακινήθηκε — ακυρώθηκε η προσπάθεια');
    }
  }
  if (msg.action !== 'click') {
    await chrome.debugger.sendCommand(source, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved', x, y, button: 'none', buttons: 0
    });
    return;
  }
  if (!await coordinateMatches(tabId, x, y, 'love', msg.identity)) {
    throw new Error('Η καρδούλα μετακινήθηκε — το κλικ ακυρώθηκε');
  }
  // Never send a mousePressed to any other hit target.
  let pressed = false;
  try {
    await chrome.debugger.sendCommand(source, 'Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1
    });
    pressed = true;
  } finally {
    if (pressed) {
      await chrome.debugger.sendCommand(source, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1
      });
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "SOCIAL_FB_LOVE_INPUT_V18") return;
  const tabId = sender.tab?.id;
  let allowed = false;
  try {
    const u = new URL(sender.url || "");
    allowed = u.protocol === "https:" &&
      (u.hostname === "www.facebook.com" || u.hostname === "facebook.com") &&
      Number.isInteger(tabId) && sender.frameId === 0;
  } catch (_) {}
  if (!allowed) {
    sendResponse({ ok: false, error: "Η εντολή επιτρέπεται μόνο σε καρτέλα Facebook" });
    return;
  }
  // Cancel scheduled idle detach as soon as a fresh command is received.
  // Even when queued behind an older command, the new command owns the session.
  if (message.action !== 'release') cancelIdleDetach(tabId);
  // Serialize events so mousePressed/mouseReleased cannot race other messages.
  const prior = queues.get(tabId) || Promise.resolve();
  const task = prior.catch(() => {}).then(() => mouse(tabId, message));
  queues.set(tabId, task);
  task.then(() => sendResponse({ ok: true })).catch(async error => {
    await detach(tabId);
    sendResponse({ ok: false, error: error?.message || String(error) });
  }).finally(() => {
    if (queues.get(tabId) === task) queues.delete(tabId);
  });
  return true;
});
