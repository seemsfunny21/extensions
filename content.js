(() => {
  "use strict";

  // Social Like Panel v3.5 — 4 in 1, adjustable inter-post delay, with optional Facebook Like / Love / Mixed.
  // Only posts without a current reaction are clicked. Never select Unlike.
  // Facebook: choose 👍 Like or ❤️ Love. Love is experimental and never falls back to Like.
  // Facebook Love alone uses chrome.debugger (permission is disclosed on install).
  if (window.__socialLikePanel?.destroy) {
    window.__socialLikePanel.destroy();
  }

  const host = location.hostname.toLowerCase();
  const platform = host.endsWith("tiktok.com") ? "tiktok" :
    host.endsWith("threads.com") ? "threads" :
    host.endsWith("instagram.com") ? "instagram" :
      host.endsWith("facebook.com") ? "facebook" : null;
  if (!platform) return;

  const PLATFORM = {
    threads: { label: "THREADS", symbol: "♥", description: "❤️ Like", emptyLimit: 60, scrollWait: 2000 },
    facebook: { label: "FACEBOOK", symbol: "👍", description: "👍 Like", emptyLimit: 60, scrollWait: 2000 },
    instagram: { label: "INSTAGRAM", symbol: "♥", description: "❤️ Like", emptyLimit: 60, scrollWait: 1600 },
    tiktok: { label: "TIKTOK", symbol: "♥", description: "❤️ Like", emptyLimit: 60, scrollWait: 2200 }
  }[platform];

  const STORE_KEY = "socialLikePanel.v1." + platform;
  const POSITION_KEY = "socialLikePanel.position.v2." + platform;
  const MIN_DELAY = 1000;
  const MAX_DELAY = 2500;
  const DEFAULT_GOAL = 500;
  const MAX_GOAL = 10000;
  const FB_STORY_HEARTS_PER_STORY = 5;
  const MAX_FB_STORY_GOAL = 500;

  const instagramStoryRoute = () => platform === 'instagram' && /^\/stories\//i.test(location.pathname);
  const facebookStoryRoute = () => platform === 'facebook' && (/^\/stories\//i.test(location.pathname) || /^\/story\.php$/i.test(location.pathname));
  const inStories = () => (platform === 'instagram' && state.view === 'stories') || (platform === 'facebook' && state.view === 'fb-stories');
  const state = { goal: DEFAULT_GOAL, storyGoal: 20, fbStoryGoal: MAX_FB_STORY_GOAL, view: instagramStoryRoute() ? 'stories' : (facebookStoryRoute() ? 'fb-stories' : 'feed'), fbMode: "like", speed: "x0", mini: true, x: null, y: null };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (Number.isSafeInteger(saved?.goal) && saved.goal >= 1 && saved.goal <= MAX_GOAL) {
      state.goal = saved.goal;
    }
    if (platform === "facebook" && ["like", "love", "mixed"].includes(saved?.fbMode)) {
      state.fbMode = saved.fbMode;
    }
    if (Number.isSafeInteger(saved?.storyGoal) && saved.storyGoal >= 1 && saved.storyGoal <= MAX_GOAL) state.storyGoal = saved.storyGoal;
    if (saved?.fbStoryGoalLimit === MAX_FB_STORY_GOAL && Number.isSafeInteger(saved?.fbStoryGoal) && saved.fbStoryGoal >= 1 && saved.fbStoryGoal <= MAX_FB_STORY_GOAL) state.fbStoryGoal = saved.fbStoryGoal;
    if (["x0", "x1", "x2"].includes(saved?.speed)) state.speed = saved.speed;
    if (typeof saved?.mini === "boolean") state.mini = saved.mini;
    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) {
      state.x = saved.x;
      state.y = saved.y;
    }
  } catch (_) {}

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        goal: state.goal, storyGoal: state.storyGoal, fbStoryGoal: state.fbStoryGoal, fbStoryGoalLimit: MAX_FB_STORY_GOAL, fbMode: state.fbMode, speed: state.speed
      }));
    } catch (_) {}
  }

  let count = 0;
  let storyCount = 0;
  let storyProcessed = new Set();
  let fbStoryCount = 0;
  let fbStoryProcessed = new Set();
  const FB_STORY_KEY = 'socialLikePanel.fbStories.attempted.v1';
  let fbStoryAttempted = new Set();
  try { fbStoryAttempted = new Set(JSON.parse(localStorage.getItem(FB_STORY_KEY) || '[]')); } catch (_) {}
  function rememberFacebookStory(key) {
    fbStoryAttempted.add(key);
    try { localStorage.setItem(FB_STORY_KEY, JSON.stringify([...fbStoryAttempted].slice(-500))); } catch (_) {}
  }
  let fbLikeCount = 0;
  let fbLoveCount = 0;
  let running = false;
  let token = 0;
  let empties = 0;
  let loveMisses = 0;
  let statusMessage = "Έτοιμο";
  let attemptedButtons = new WeakSet();
  let attemptedArticles = new WeakSet();
  let attemptedPermalinks = new Set();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const SPEED_FACTOR = Object.freeze({ x0: 1, x1: 0.75, x2: 0.5 });
  const randomDelay = () => {
    const factor = SPEED_FACTOR[state.speed] ?? 1;
    const min = Math.round(MIN_DELAY * factor);
    const max = Math.round(MAX_DELAY * factor);
    return min + Math.floor(Math.random() * (max - min + 1));
  };
  const label = el => (el?.getAttribute("aria-label") || "").trim();

  function onScreen(element, topMin = 0, bottomPadding = 0) {
    if (!element || !element.isConnected || !element.getClientRects().length) return false;
    const r = element.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= topMin &&
      r.bottom <= innerHeight - bottomPadding && r.left >= 0 && r.right <= innerWidth;
  }

  // ----------- THREADS -----------
  function threadsNext() {
    const svgs = document.querySelectorAll('svg[title="Like"]');
    for (const svg of svgs) {
      const button = svg.closest('[role="button"]');
      if (!button || attemptedButtons.has(button) || !onScreen(button)) continue;
      if (button.getAttribute("aria-pressed") === "true") continue;
      return { button };
    }
    return null;
  }
  function threadsLiked(target) {
    const button = target.button;
    return button.isConnected && (
      button.getAttribute("aria-pressed") === "true" ||
      !!button.querySelector('svg[title="Liked"],svg[title="Unlike"],[aria-label="Liked"],[aria-label="Unlike"]')
    );
  }

  // ----------- FACEBOOK FEED -----------
  function facebookFresh(text) {
    return /^react with like to\b/i.test(text) ||
      /^(like|like this post|μου αρέσει|μ' αρέσει)$/i.test(text);
  }
  function facebookReaction(el) {
    if (!el) return null;
    const value = label(el);
    if (/^(remove like from\b|change like reaction\b|unlike$|liked$)/i.test(value) ||
        /^αφαίρεση (μου αρέσει|like)/i.test(value)) return "like";
    if (/^(remove love from\b|change love reaction\b)/i.test(value) ||
        /^αφαίρεση (love|τέλειο|αγάπη)/i.test(value)) return "love";
    return null;
  }
  function facebookScope(marker) {
    const post = marker.closest('[role="article"],article,[data-pagelet^="FeedUnit_"]');
    if (post) return post;
    let best = marker.parentElement;
    let el = marker.parentElement;
    for (let depth = 0; el && depth < 16 && el !== document.body; depth++) {
      const n = el.querySelectorAll('[data-ad-rendering-role="like_button"]').length;
      if (n > 1) break;
      if (n === 1) best = el;
      el = el.parentElement;
    }
    return best;
  }
  function fbButtonClear(button) {
    if (!onScreen(button, 16, 16)) return false;
    const c = fbCenter(button);
    const hit = document.elementFromPoint(c.x, c.y);
    return !!hit && (hit === button || button.contains(hit));
  }
  function facebookNext() {
    const candidates = new Map();
    for (const marker of document.querySelectorAll('[data-ad-rendering-role="like_button"]')) {
      const button = marker.closest('[role="button"],button');
      if (!button) continue;
      candidates.set(button, { button, marker, scope: facebookScope(marker) });
    }
    for (const button of document.querySelectorAll('[role="button"][aria-label^="React with Like to"]')) {
      if (candidates.has(button) || button.closest('[role="toolbar"],[role="dialog"]')) continue;
      const scope = button.closest('[role="article"],article,[data-pagelet^="FeedUnit_"]');
      if (!scope) continue;
      candidates.set(button, {
        button, marker: button.querySelector('[data-ad-rendering-role="like_button"]'), scope
      });
    }
    for (const target of candidates.values()) {
      const { button } = target;
      if (attemptedButtons.has(button) || !facebookFresh(label(button))) continue;
      if (!fbButtonClear(button)) continue;
      return target;
    }
    return null;
  }
  function facebookLiked(target, desired = "like") {
    if (target.button.isConnected && facebookReaction(target.button) === desired) return true;
    const marker = target.marker?.isConnected ? target.marker :
      (target.scope?.isConnected ? target.scope.querySelector('[data-ad-rendering-role="like_button"]') : null);
    return !!marker && facebookReaction(marker.closest('[role="button"],button')) === desired;
  }

  function fbDebugInput(action, x, y, identity) {
    if (!chrome?.runtime?.id) {
      return Promise.reject(new Error("Το extension δεν είναι ενεργό."));
    }
    return chrome.runtime.sendMessage({
      type: "SOCIAL_FB_LOVE_INPUT_V18", action, x, y, identity
    }).then(result => {
      if (!result?.ok) throw new Error(result?.error || "Αποτυχία εισόδου ποντικιού");
    });
  }

  function fbCenter(el) {
    const r = el.getBoundingClientRect();
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
  }

  function fbLoveCandidate(source) {
    if (!source?.isConnected || !facebookFresh(label(source))) return null;
    const anchor = fbCenter(source);
    const candidates = [...document.querySelectorAll(
      '[role="toolbar"] [role="button"][aria-label="Love"]'
    )].filter(el => {
      const toolbar = el.closest('[role="toolbar"]');
      if (!toolbar || !onScreen(el, 2, 2) || !onScreen(toolbar)) return false;
      if (el.closest('#social-like-panel-3in1')) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.width > 110 || r.height < 20 || r.height > 110) return false;
      const controls = toolbar.querySelectorAll('[role="button"]');
      if (controls.length < 3) return false;
      const c = fbCenter(el);
      if (c.y < anchor.y - 380 || c.y > anchor.y + 95 ||
          Math.abs(c.x - anchor.x) > 520) return false;
      const hit = document.elementFromPoint(c.x, c.y);
      return !!hit && (hit === el || el.contains(hit) ||
        hit.closest?.('[role="button"][aria-label="Love"]') === el);
    }).sort((a, b) => {
      const ca = fbCenter(a), cb = fbCenter(b);
      return Math.hypot(ca.x - anchor.x, ca.y - anchor.y) -
        Math.hypot(cb.x - anchor.x, cb.y - anchor.y);
    });
    if (candidates.length > 1) {
      const dist = el => {
        const c = fbCenter(el);
        return Math.hypot(c.x - anchor.x, c.y - anchor.y);
      };
      if (dist(candidates[1]) - dist(candidates[0]) < 120) return null;
    }
    return candidates[0] || null;
  }

  async function attemptFacebookLoveOnce(target, ownToken) {
    if (!facebookFresh(label(target.button)) || !fbButtonClear(target.button)) return false;
    const identity = 'fb' + Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
    target.button.setAttribute('data-social-like-source-id', identity);
    let loveMarked = null;
    let beganDebug = false;
    try {
      const likePoint = fbCenter(target.button);
      await fbDebugInput('hoverLike', likePoint.x, likePoint.y, identity);
      beganDebug = true;
      let love = null;
      for (let i = 0; i < 22; i++) {
        await sleep(160);
        if (!running || token !== ownToken || !facebookFresh(label(target.button))) return false;
        love = fbLoveCandidate(target.button);
        if (love) break;
        if (i === 7 || i === 15) {
          if (fbButtonClear(target.button)) {
            const c = fbCenter(target.button);
            try { await fbDebugInput('hoverLike', c.x, c.y, identity); }
            catch (_) {}
          }
        }
      }
      if (!love) {
        console.warn('Facebook Love: δεν βρέθηκε ορατή καρδούλα της τρέχουσας δημοσίευσης.');
        return false;
      }
      loveMarked = love;
      loveMarked.setAttribute('data-social-like-love-id', identity);
      let point = fbCenter(love);
      await fbDebugInput('move', point.x, point.y, identity);
      await sleep(160);
      if (!running || token !== ownToken) return false;

      love = fbLoveCandidate(target.button);
      if (!love) return false;
      if (love !== loveMarked) {
        loveMarked.removeAttribute('data-social-like-love-id');
        loveMarked = love;
        loveMarked.setAttribute('data-social-like-love-id', identity);
      }
      point = fbCenter(love);
      await fbDebugInput('move', point.x, point.y, identity);
      await sleep(100);
      if (!running || token !== ownToken ||
          !facebookFresh(label(target.button)) ||
          fbLoveCandidate(target.button) !== love) return false;
      await fbDebugInput('click', point.x, point.y, identity);
      return true;
    } catch (error) {
      console.warn('Facebook Love: ασφαλής διακοπή, δεν πατήθηκε άγνωστο σημείο.', error.message);
      return false;
    } finally {
      target.button.removeAttribute('data-social-like-source-id');
      loveMarked?.removeAttribute('data-social-like-love-id');
      if (beganDebug) {
        try { await fbDebugInput('release'); } catch (_) {}
      }
    }
  }

  async function selectFacebookLove(target, ownToken) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!running || token !== ownToken ||
          !target.button.isConnected || !facebookFresh(label(target.button))) return false;
      if (attempt === 1) {
        try { await fbDebugInput('move', 2, Math.max(2, innerHeight - 3)); }
        catch (_) {}
        const r = target.button.getBoundingClientRect();
        if (r.top < 95 || r.bottom > innerHeight - 110) {
          target.button.scrollIntoView({ behavior: 'instant', block: 'center' });
        }
        await sleep(350);
        if (!running || token !== ownToken || !fbButtonClear(target.button)) return false;
        update('❤️ Δεύτερη ασφαλής προσπάθεια στην ίδια ανάρτηση...');
      }
      if (await attemptFacebookLoveOnce(target, ownToken)) return true;
    }
    return false;
  }

  // ----------- INSTAGRAM FEED -----------
  const IG_UNLIKED = [
    'svg[aria-label="Like"]', 'svg[aria-label^="Μου αρέσει"]',
    'svg[title="Like"]', 'svg[title^="Μου αρέσει"]',
    'button[aria-label="Like"]', 'button[aria-label^="Μου αρέσει"]'
  ].join(",");
  const IG_LIKED = [
    'svg[aria-label="Unlike"]', 'svg[aria-label="Liked"]',
    'svg[aria-label="Δεν μου αρέσει"]', 'svg[title="Δεν μου αρέσει"]',
    'svg[title="Unlike"]', 'button[aria-label="Unlike"]',
    'button[aria-label="Liked"]', 'button[aria-label="Δεν μου αρέσει"]'
  ].join(",");
  const IG_OTHER_ACTIONS = 'svg[aria-label="Comment"],svg[aria-label="Share Post"],svg[aria-label="Share"],svg[aria-label="Σχόλιο"]';
  function instagramActionRow(article) {
    const sections = [...article.querySelectorAll("section")];
    return sections.find(s => s.querySelector(IG_OTHER_ACTIONS) && s.querySelector(`${IG_UNLIKED},${IG_LIKED}`)) ||
      sections.find(s => s.querySelector(`${IG_UNLIKED},${IG_LIKED}`)) || null;
  }
  function instagramPostKey(article) {
    const link = article.querySelector('a[href^="/p/"],a[href^="/reel/"],a[href*="instagram.com/p/"],a[href*="instagram.com/reel/"]');
    if (!link) return null;
    try {
      const url = new URL(link.href, location.origin);
      const match = url.pathname.match(/^\/(p|reel)\/([^/]+)/);
      return match ? `${match[1]}/${match[2]}` : null;
    } catch (_) { return null; }
  }
  function instagramNext() {
    for (const article of document.querySelectorAll("article")) {
      if (attemptedArticles.has(article)) continue;
      const key = instagramPostKey(article);
      if (key && attemptedPermalinks.has(key)) {
        attemptedArticles.add(article);
        continue;
      }
      const row = instagramActionRow(article);
      if (!row) continue;
      const selected = row.querySelector(IG_LIKED);
      const fresh = row.querySelector(IG_UNLIKED);
      if (!selected && !fresh) continue;
      if (!onScreen(fresh || selected, 70, 8)) continue;
      if (selected) {
        attemptedArticles.add(article);
        if (key) attemptedPermalinks.add(key);
        continue;
      }
      const button = fresh.closest('button,[role="button"]');
      if (!button || !onScreen(button, 70, 8)) continue;
      if (button.getAttribute("aria-pressed") === "true") {
        attemptedArticles.add(article);
        if (key) attemptedPermalinks.add(key);
        continue;
      }
      return { article, row, button, key };
    }
    return null;
  }
  function instagramLiked(target) {
    return target.article.isConnected && !!instagramActionRow(target.article)?.querySelector(IG_LIKED);
  }

  // ----------- TIKTOK -----------
  let ttProcessedKeys = new Set();
  const ttCardIdentifiers = new WeakMap();
  let ttCardSerial = 0;
  const TT_ICON = '[data-e2e="like-icon"],[data-e2e="browse-like-icon"]';
  // Allow slow TikTok feed transitions up to ~22 seconds before stopping safely.
  const TT_TRANSITION_ATTEMPTS = 120;
  const TT_NEXT = [
    '[data-e2e="feed-navigation-next"]',
    '[data-e2e="video-switch-next-arrow"]',
    'button[data-e2e="arrow-right"]',
    'button[aria-label="Next video"]',
    'button[aria-label="Next Video"]',
    'button[aria-label="Next"]',
    'button[aria-label="Επόμενο βίντεο"]'
  ].join(',');

  function ttRectVisible(el) {
    if (!el?.isConnected || !el.getClientRects().length) return 0;
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left));
    const h = Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
    return w * h / Math.max(1, r.width * r.height);
  }

  function ttKeyFromCard(card) {
    if (!card) return null;
    const wrapper = card.matches?.('[id^="xgwrapper-0-"]') ? card :
      card.querySelector('[id^="xgwrapper-0-"]');
    const match = wrapper?.id?.match(/^xgwrapper-0-(\d{5,})$/);
    if (match) return match[1];
    const url = card.querySelector('a[href*="/video/"]')?.getAttribute('href') || '';
    return url.match(/\/video\/(\d{5,})/)?.[1] || null;
  }

  function ttCardObjectKey(el) {
    if (!el) return 'no-card';
    if (!ttCardIdentifiers.has(el)) ttCardIdentifiers.set(el, String(++ttCardSerial));
    return ttCardIdentifiers.get(el);
  }

  function ttIsLive(scope) {
    if (!scope?.isConnected) return false;
    const links = scope.querySelectorAll('a[href*="/live"],a[href="/live"]');
    for (const a of links) {
      const href = (a.getAttribute('href') || '').split('?')[0];
      if (/^\/(?:@[^/]+\/)?live\/?$/i.test(href) && ttRectVisible(a) > 0) return true;
    }
    const marks = scope.querySelectorAll('[data-e2e*="live" i],[aria-label],[title]');
    for (const el of marks) {
      if (ttRectVisible(el) === 0) continue;
      const e2e = (el.getAttribute('data-e2e') || '').toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').trim();
      const title = (el.getAttribute('title') || '').trim();
      if (/^(?:live|live-badge|live-icon|live-tag|live-room|live-now|live-label)$/.test(e2e) ||
          /^(?:live now|click to watch live|watch live|ζωντανά)$/i.test(aria) ||
          /^(?:live now|click to watch live|watch live)$/i.test(title)) return true;
    }
    for (const el of scope.querySelectorAll('span,div,button')) {
      if (el.children.length > 2 || ttRectVisible(el) === 0) continue;
      const text = (el.textContent || '').trim();
      if (text.length < 45 && /^(?:LIVE now|Click to watch LIVE|Watch LIVE|ΖΩΝΤΑΝΑ)$/i.test(text)) return true;
    }
    return false;
  }

  function ttActiveCard() {
    const cards = [...document.querySelectorAll('[data-e2e="feed-video"]')]
      .filter(card => ttRectVisible(card) > 0.35);
    if (!cards.length) return null;
    const playing = cards.filter(card => [...card.querySelectorAll('video')]
      .some(v => !v.paused && v.readyState >= 2 && ttRectVisible(v) > 0.45));
    if (playing.length === 1) return playing[0];
    if (playing.length > 1) return null;
    cards.sort((a,b) => ttRectVisible(b) - ttRectVisible(a));
    if (cards.length > 1 && ttRectVisible(cards[0]) - ttRectVisible(cards[1]) < 0.25) return null;
    return cards[0];
  }

  function ttActiveVideo() {
    const videos = [...document.querySelectorAll('video')]
      .filter(video => ttRectVisible(video) > 0.2);
    videos.sort((a, b) => {
      const aPlaying = !a.paused && a.readyState >= 2 ? 1 : 0;
      const bPlaying = !b.paused && b.readyState >= 2 ? 1 : 0;
      return bPlaying - aPlaying || ttRectVisible(b) - ttRectVisible(a);
    });
    return videos[0] || null;
  }

  function ttVideoFallbackKey(video) {
    if (!video) return null;
    const media = video.getAttribute('poster') || video.currentSrc || video.getAttribute('src') || '';
    if (!media) return 'element:' + ttCardObjectKey(video);
    let hash = 2166136261;
    for (let i = 0; i < media.length; i++) {
      hash ^= media.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return 'media:' + (hash >>> 0).toString(36);
  }

  function ttActiveIdentity() {
    const card = ttActiveCard();
    const cardId = ttKeyFromCard(card);
    const video = ttActiveVideo();
    const cinema = document.querySelector('[data-e2e="anchoring-chrome-host"]');
    const overlayId = cinema?.querySelector('[data-more-menu-item-id]')?.getAttribute('data-more-menu-item-id');
    const overlayVideoId = overlayId?.match(/\d{5,}/)?.[0] || null;
    const directId = location.pathname.match(/\/video\/(\d{5,})/)?.[1] || null;
    const cardLive = ttIsLive(card);
    const overlayLive = ttIsLive(cinema);

    if (cardLive || (overlayLive && !cardId && !directId)) {
      const liveNode = card || cinema;
      if (!liveNode) return null;
      const liveLink = [...liveNode.querySelectorAll('a[href*="/live"]')]
        .find(a => /^\/(?:@[^/]+\/)?live\/?$/i.test((a.getAttribute('href') || '').split('?')[0]));
      const liveName = liveLink?.getAttribute('href') || '';
      return { key: 'live:' + ttCardObjectKey(liveNode) + ':' + liveName, card, cinema, live: true };
    }

    if (cardId && overlayVideoId && cardId !== overlayVideoId) return null;
    const id = cardId || overlayVideoId || directId;
    // Prefer the active feed card's identity. TikTok can recycle the same
    // player/video node while advancing the feed, so include the feed-card DOM
    // id and its media fingerprint even when a numeric video ID is present.
    // This also avoids treating a successful native Next transition as a stall.
    const cardVideo = card?.querySelector('video') || null;
    const fallbackVideo = cardVideo || video;
    const cardFingerprint = card
      ? 'node:' + ttCardObjectKey(card) +
        ':dom:' + (card.id || 'no-dom-id') +
        ':media:' + (ttVideoFallbackKey(fallbackVideo) || 'no-media')
      : null;
    const fallbackKey = id ? null : card
      ? 'card:' + cardFingerprint
      : ttVideoFallbackKey(video);
    return id
      ? { key: 'video:' + id + (cardFingerprint ? ':' + cardFingerprint : ''), card, cinema, video: fallbackVideo, live: false }
      : fallbackKey
        ? { key: fallbackKey, card, cinema, video: fallbackVideo, live: false }
        : null;
  }

  function ttActionButton(icon) {
    return icon.closest('button,[role="button"]') ||
      (icon.matches('button,[role="button"]') ? icon : null);
  }

  function ttLikedState(button, icon) {
    for (const node of [button, icon]) {
      const pressed = node?.getAttribute('aria-pressed');
      if (pressed === 'true') return 'liked';
      if (pressed === 'false') return 'fresh';
    }
    for (const node of [button, icon]) {
      const aria = (node?.getAttribute('aria-label') || '').trim().toLowerCase();
      if (/^(unlike|unlike video|remove like|remove like from video|δεν μου αρέσει)$/.test(aria)) return 'liked';
      if (/^(like|like video|μου αρέσει|μου αρέσει το βίντεο)$/.test(aria)) return 'fresh';
    }
    return 'unknown';
  }

  function ttCurrent() {
    const id = ttActiveIdentity();
    if (!id) return null;
    const { card, cinema } = id;
    if (id.live) return { key: id.key, live: true, risk: true, state: 'unknown' };
    const icons = [...document.querySelectorAll(TT_ICON)].filter(icon => {
      if (icon.closest('#social-like-panel-3in1,[data-e2e="comment-list"],[data-e2e="comment-level-1"]')) return false;
      const button = ttActionButton(icon);
      if (!button || button.closest('a') || !onScreen(button, 4, 4)) return false;
      const r = button.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left+r.right)/2, (r.top+r.bottom)/2);
      return !!hit && (button === hit || button.contains(hit));
    });
    const cards = icons.filter(icon => card && card.contains(icon));
    const overlay = icons.filter(icon => cinema && cinema.contains(icon));
    const relevant = overlay.length ? overlay : (cards.length ? cards : icons);
    if (relevant.length !== 1) return null;
    const icon = relevant[0];
    const button = ttActionButton(icon);
    const scope = card || cinema || button.closest('[data-e2e="browse-video"],article') || button.parentElement;
    const risk = scope && (
      scope.querySelector('[data-e2e="ad-tag"],[data-e2e="ttam-ads-cta"],a[href$="/live"],a[href="/live"]') ||
      scope.matches('[data-e2e="ad-tag"]')
    );
    return { key: id.key, live: false, button, icon, risk: !!risk, state: ttLikedState(button, icon) };
  }

  async function ttWaitForNewItem(previous, ownToken, previousCard = null, expectedCard = null) {
    for (let i=0; i<TT_TRANSITION_ATTEMPTS; i++) {
      await sleep(180);
      if (!running || token !== ownToken) return false;
      // When skipping a LIVE/ad card, confirm that the known following feed
      // card has actually entered the viewport. TikTok may keep the LIVE
      // player/card as the active playing element while virtualizing the feed.
      if (expectedCard?.isConnected && ttRectVisible(expectedCard) > 0.55) return true;
      const card = ttActiveCard();
      // A new visible feed-card object is sufficient evidence of movement,
      // even when TikTok does not expose a stable video URL/ID.
      if (previousCard && card && card !== previousCard && ttRectVisible(card) > 0.35) return true;
      const id = ttActiveIdentity();
      if (id && id.key !== previous) return true;
      if ([9, 29, 49, 69, 89, 109].includes(i)) {
        update(`TikTok: αναζήτηση επόμενου (${i + 1}/${TT_TRANSITION_ATTEMPTS})...`);
      }
    }
    return false;
  }

  function ttScrollParent(anchor) {
    // TikTok may render the active card through a nested/player wrapper.
    // Resolve the actual feed scroller globally first, then verify that it
    // contains the anchor when possible; an ancestor-only walk can miss it.
    const feedContainers = [...document.querySelectorAll('[class*="DivColumnListContainer"]')]
      .filter(el => el.scrollHeight > el.clientHeight + 30);
    const containingFeed = anchor instanceof Element
      ? feedContainers.find(el => el.contains(anchor))
      : null;
    if (containingFeed) return containingFeed;
    if (feedContainers.length === 1) return feedContainers[0];

    let node = anchor instanceof Element ? anchor.parentElement : null;
    let firstScrollable = null;
    while (node && node !== document.body && node !== document.documentElement) {
      const css = getComputedStyle(node);
      const scrollable = /(?:auto|scroll|overlay)/.test(css.overflowY) &&
        node.scrollHeight > node.clientHeight + 30;
      if (scrollable) {
        if (String(node.className || '').includes('DivColumnListContainer')) return node;
        if (!firstScrollable) firstScrollable = node;
      }
      node = node.parentElement;
    }
    if (firstScrollable) return firstScrollable;
    const root = document.scrollingElement;
    if (root && root.scrollHeight > root.clientHeight + 30) return root;
    return null;
  }

  async function ttAdvance(previous, ownToken) {
    const initial = ttActiveIdentity();
    if (!initial || initial.key !== previous) return !!initial;

    const current = initial.card || ttActiveCard();

    // Prefer TikTok's own Next control. A manual Next click was confirmed to
    // recover the feed when automated scrolling stalled. Revalidate the
    // control immediately before clicking and never click an ambiguous target.
    const nextButtons = [...document.querySelectorAll(TT_NEXT)].filter(button => {
      if (!button.isConnected || button.disabled ||
          button.getAttribute('aria-disabled') === 'true' ||
          !onScreen(button, 0, 0)) return false;
      const r = button.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return !!hit && (hit === button || button.contains(hit));
    });
    const nativeNext = nextButtons.find(button =>
      button.matches('[data-e2e="feed-navigation-next"]')
    ) || (nextButtons.length === 1 ? nextButtons[0] : null);

    if (nativeNext) {
      const check = ttActiveIdentity();
      if (!running || token !== ownToken || !check || check.key !== previous ||
          !nativeNext.isConnected || nativeNext.disabled ||
          nativeNext.getAttribute('aria-disabled') === 'true' ||
          !onScreen(nativeNext, 0, 0)) return false;

      const r = nativeNext.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!hit || (hit !== nativeNext && !nativeNext.contains(hit))) return false;

      nativeNext.click();
      // A click is not success: wait for a genuinely different active card/ID.
      return await ttWaitForNewItem(previous, ownToken, current);
    }

    // Scroll fallback only when TikTok's native Next control is unavailable.
    const scrollParent = ttScrollParent(current || initial.cinema || initial.video || null);
    if (current) {
      const cards = [...document.querySelectorAll('[data-e2e="feed-video"]')];
      const index = cards.indexOf(current);
      const following = index >= 0 ? cards[index + 1] : null;
      if (following && scrollParent && scrollParent.contains(current) &&
          scrollParent.contains(following)) {
        const before = scrollParent.scrollTop;
        const cardRect = following.getBoundingClientRect();
        const feedRect = scrollParent.getBoundingClientRect();
        const desired = before + (cardRect.top + cardRect.height / 2) -
          (feedRect.top + feedRect.height / 2);
        scrollParent.scrollTo({top: Math.max(0, desired), behavior: 'instant'});
        await sleep(350);
        if (!running || token !== ownToken) return false;
        if (scrollParent.scrollTop <= before + 40) {
          scrollParent.scrollBy({top: Math.max(300, Math.round(scrollParent.clientHeight * 0.85)),
            behavior: 'instant'});
          await sleep(350);
          if (!running || token !== ownToken) return false;
        }
        return await ttWaitForNewItem(previous, ownToken, current, following);
      }
    }

    const step = Math.max(300, Math.round(
      (scrollParent?.clientHeight || innerHeight || 700) * 0.85
    ));
    if (scrollParent) scrollParent.scrollBy({top: step, behavior: 'instant'});
    else window.scrollBy({top: step, behavior: 'instant'});
    await sleep(400);
    if (!running || token !== ownToken) return false;
    return await ttWaitForNewItem(previous, ownToken, current);
  }

  async function runTikTok(ownToken) {
    let noVideo = 0;
    while (running && token === ownToken && count < state.goal) {
      let target = ttCurrent();
      if (!target) {
        if (++noVideo >= PLATFORM.emptyLimit) {
          stop('⏸ Δεν αναγνωρίστηκε ενεργό βίντεο ή μοναδικό ❤️.\nΆνοιξε τη ροή Για εσένα και πάτησε Start.');
          return;
        }
        update(`TikTok: αναμονή για ενεργό βίντεο (${noVideo}/${PLATFORM.emptyLimit})...`);
        await sleep(700);
        continue;
      }
      noVideo = 0;
      const key = target.key;
      if (!ttProcessedKeys.has(key)) {
        ttProcessedKeys.add(key);
        if (target.live || target.risk || target.state === 'liked') {
          update(target.live ? '↷ Παράλειψη LIVE — επόμενο βίντεο' :
            target.risk ? '↷ Παράλειψη διαφήμισης' : '↷ Το βίντεο έχει ήδη ❤️');
        } else if (target.state !== 'fresh') {
          stop('⏸ Δεν μπορώ να διαπιστώσω αν υπάρχει ήδη Like.\nΔεν θα πατήσω για να μην το αφαιρέσω.');
          return;
        } else {
          const check = ttCurrent();
          if (!check || check.key !== key || check.button !== target.button || check.state !== 'fresh') {
            stop('⏸ Το βίντεο άλλαξε πριν από το Like. Δοκίμασε Start.');
            return;
          }
          target.button.click();
          let confirmedLike = false;
          for (let i=0; i<16; i++) {
            await sleep(220);
            if (!running || token !== ownToken) return;
            const current = ttCurrent();
            if (current?.key !== key) {
              stop('⏸ Άλλαξε το βίντεο πριν επιβεβαιωθεί η καρδούλα.');
              return;
            }
            if (current.state === 'liked') { confirmedLike=true; break; }
          }
          if (!confirmedLike) {
            stop('⚠️ Δεν επιβεβαιώθηκε το ❤️ TikTok.\nΔεν επαναλαμβάνω το κλικ για αποφυγή Unlike.');
            return;
          }
          count++;
          update(count >= state.goal ? '✅ Ολοκληρώθηκε' : '✓ Επιβεβαιωμένο TikTok ❤️');
          if (count >= state.goal) { stop('✅ Ολοκληρώθηκε'); return; }
          await sleep(randomDelay());
        }
      }
      if (!running || token !== ownToken) return;
      update('TikTok: επόμενο βίντεο...');
      let advanced = await ttAdvance(key, ownToken);
      if (!running || token !== ownToken) return;

      // Recovery: if the first navigation attempt did not produce a confirmed
      // transition, retry TikTok's native Skip once, but ONLY if the original
      // video is still active. Never issue a second skip after an unconfirmed
      // first click if the active identity has already changed.
      if (!advanced) {
        await sleep(500);
        if (!running || token !== ownToken) return;
        const stillOnOriginal = ttActiveIdentity();
        if (stillOnOriginal?.key === key) {
          const recoveryButtons = [...document.querySelectorAll(TT_NEXT)].filter(button => {
            if (!button.isConnected || button.disabled ||
                button.getAttribute('aria-disabled') === 'true' ||
                !onScreen(button, 0, 0)) return false;
            const r = button.getBoundingClientRect();
            const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return !!hit && (hit === button || button.contains(hit));
          });
          const recoveryNext = recoveryButtons.find(button =>
            button.matches('[data-e2e="feed-navigation-next"]')
          ) || (recoveryButtons.length === 1 ? recoveryButtons[0] : null);
          if (recoveryNext && running && token === ownToken &&
              ttActiveIdentity()?.key === key) {
            update('TikTok: δεύτερη προσπάθεια Skip...');
            recoveryNext.click();
            advanced = await ttWaitForNewItem(key, ownToken, stillOnOriginal.card);
          }
        } else if (stillOnOriginal && stillOnOriginal.key !== key) {
          // The first Skip may have worked even if the original wait missed it.
          advanced = true;
        }
      }

      if (!advanced) {
        stop('⏸ Δεν επιβεβαιώθηκε το Skip μετά από δεύτερη προσπάθεια.\nΈλεγξε τη ροή και πάτησε Start.');
        return;
      }
      await sleep(700);
    }
  }

  function nextTarget() {
    if (platform === "instagram") return instagramNext();
    if (platform === "facebook") return facebookNext();
    return threadsNext();
  }
  function confirmed(target, desired = "like") {
    if (platform === "instagram") return instagramLiked(target);
    if (platform === "facebook") return facebookLiked(target, desired);
    return threadsLiked(target);
  }
  function markAttempted(target) {
    attemptedButtons.add(target.button);
    if (platform === "instagram") {
      attemptedArticles.add(target.article);
      if (target.key) attemptedPermalinks.add(target.key);
    }
  }
  function scrollFeed() {
    const oldY = window.scrollY;
    window.scrollBy({ top: Math.round(innerHeight * (platform === "facebook" ? 0.30 : 0.75)), behavior: "instant" });
    if (platform !== "instagram" || window.scrollY !== oldY) return;
    const example = document.querySelector("article");
    for (let el = example?.parentElement; el && el !== document.body; el = el.parentElement) {
      const css = getComputedStyle(el);
      if (/auto|scroll/.test(css.overflowY) && el.scrollHeight > el.clientHeight + 50) {
        el.scrollTop += Math.round(el.clientHeight * 0.7);
        return;
      }
    }
  }

  // ----------- INSTAGRAM STORIES -----------
  const IG_STORY_FRESH = [
    'svg[aria-label="Like"]', 'svg[aria-label="Like story"]',
    'svg[aria-label^="Μου αρέσει"]',
    'button[aria-label="Like"]', 'button[aria-label="Like story"]',
    'button[aria-label^="Μου αρέσει"]'
  ].join(',');
  const IG_STORY_LIKED = [
    'svg[aria-label="Unlike"]', 'svg[aria-label="Liked"]',
    'svg[aria-label="Δεν μου αρέσει"]',
    'button[aria-label="Unlike"]', 'button[aria-label="Liked"]',
    'button[aria-label="Δεν μου αρέσει"]'
  ].join(',');

  function storyIsVisible(button) {
    if (!button || !onScreen(button, 4, 4) ||
        button.closest('#social-like-panel-3in1,article,nav,[role="navigation"]')) return false;
    const r = button.getBoundingClientRect();
    if (r.width > 150 || r.height > 130) return false;
    const x=(r.left+r.right)/2, y=(r.top+r.bottom)/2;
    const hit=document.elementFromPoint(x,y);
    return !!hit && (hit===button || button.contains(hit));
  }
  function storyAction(selectors) {
    return [...document.querySelectorAll(selectors)]
      .map(el => el.closest('button,[role="button"]') ||
        (el.matches('button,[role="button"]') ? el : null))
      .filter(storyIsVisible)
      .sort((a,b) => {
        const ar=a.getBoundingClientRect(), br=b.getBoundingClientRect();
        return Math.abs((ar.left+ar.right)/2-innerWidth/2) -
          Math.abs((br.left+br.right)/2-innerWidth/2);
      })[0] || null;
  }
  function storyIdentity(button) {
    const media=[...document.querySelectorAll('video,img')]
      .filter(el => {
        if (!onScreen(el, 0, 0) || el.closest('#social-like-panel-3in1')) return false;
        const r=el.getBoundingClientRect();
        return r.width>140 && r.height>160 &&
          Math.abs((r.left+r.right)/2-innerWidth/2)<innerWidth*0.28;
      })
      .sort((a,b)=> b.getBoundingClientRect().width*b.getBoundingClientRect().height-
                       a.getBoundingClientRect().width*a.getBoundingClientRect().height)[0];
    const source=media?.currentSrc || media?.getAttribute('src') || '';
    if (!source || !button) return null;
    return location.pathname+'|'+source.slice(0,320);
  }
  function instagramStoryCurrent() {
    if (!instagramStoryRoute()) return {state:'no-viewer'};
    const liked=storyAction(IG_STORY_LIKED);
    const fresh=storyAction(IG_STORY_FRESH);
    if (liked && fresh && liked !== fresh) return {state:'ambiguous'};
    const button=liked || fresh;
    if (!button) return {state:'unknown'};
    const key=storyIdentity(button);
    if (!key) return {state:'unknown'};
    return {state:liked?'liked':'fresh', button, key};
  }
  const IG_STORY_FORWARD_LABELS = new Set([
    'next', 'next story', 'next stories', 'forward',
    'επόμενο', 'επόμενη', 'επόμενη ιστορία', 'επόμενες ιστορίες'
  ]);
  function storyForwardLabel(el) {
    return (el?.getAttribute('aria-label') || el?.getAttribute('title') ||
      el?.querySelector?.('title')?.textContent || '').trim().toLocaleLowerCase();
  }
  function storyNextVisible(control, icon) {
    if (!control?.isConnected || !icon?.isConnected ||
        control.closest('#social-like-panel-3in1,article') ||
        control.matches('[disabled],[aria-disabled="true"]') ||
        control.closest('[aria-hidden="true"]')) return false;
    const r = icon.getBoundingClientRect();
    if (r.width < 5 || r.height < 5 ||
        r.width > 120 || r.height > 120) return false;
    const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    if (x <= innerWidth / 2 || x < 0 || x >= innerWidth ||
        y < 3 || y >= innerHeight - 3) return false;
    const style = getComputedStyle(icon);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === control || control.contains(hit));
  }
  function instagramStoryNext() {
    if (!instagramStoryRoute()) return null;
    const controls = [];
    const arrows = document.querySelectorAll(
      'button[aria-label],button[title],[role="button"][aria-label],' +
      '[role="button"][title],svg[aria-label],svg[title]'
    );
    for (const icon of arrows) {
      if (!IG_STORY_FORWARD_LABELS.has(storyForwardLabel(icon))) continue;
      const control = icon.closest('button,[role="button"]');
      if (!control || !storyNextVisible(control, icon)) continue;
      controls.push({control, icon});
    }
    const distinct = [...new Map(controls.map(item=>[item.control,item])).values()];
    const media = [...document.querySelectorAll('video,img')]
      .filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 140 && r.height > 160 && r.top < innerHeight &&
          r.bottom > 0 && Math.abs((r.left+r.right)/2-innerWidth/2) < innerWidth*0.28;
      })
      .sort((a,b) => {
        const ar=a.getBoundingClientRect(), br=b.getBoundingClientRect();
        return br.width*br.height-ar.width*ar.height;
      })[0];
    const mr = media?.getBoundingClientRect();
    distinct.sort((a,b) => {
      const score = item => {
        const r=item.icon.getBoundingClientRect();
        const x=(r.left+r.right)/2, y=(r.top+r.bottom)/2;
        return mr ? Math.abs(x-mr.right)*2+Math.abs(y-(mr.top+mr.bottom)/2)
          : Math.abs(y-innerHeight/2)-x*0.1;
      };
      return score(a)-score(b);
    });
    return distinct[0]?.control || null;
  }
  async function advanceInstagramStory(previousKey, ownToken) {
    for (let i=0;i<22;i++) {
      if (!running || ownToken!==token) return false;
      const current=instagramStoryCurrent();
      if (current.key && current.key!==previousKey) return true;
      if (current.state==='no-viewer') return false;
      const next=instagramStoryNext();
      if (next) {
        const currentAgain=instagramStoryCurrent();
        if (currentAgain.key && currentAgain.key!==previousKey) return true;
        if (instagramStoryNext()!==next) {await sleep(180);continue;}
        next.click();
        for (let j=0;j<32;j++) {
          await sleep(250);
          if (!running || ownToken!==token) return false;
          const following=instagramStoryCurrent();
          if (following.key && following.key!==previousKey) return true;
          if (following.state==='no-viewer') return false;
        }
        return false;
      }
      await sleep(220);
    }
    return false;
  }
  async function runInstagramStories(ownToken) {
    if (!instagramStoryRoute()) { stop('📷 Άνοιξε πρώτα μια ιστορία στο Instagram και μετά Start.');return; }
    while (running && ownToken===token && storyCount < state.storyGoal) {
      const item=instagramStoryCurrent();
      if (item.state==='no-viewer') {stop('⏸ Έκλεισε η προβολή ιστοριών.');return;}
      if (item.state==='unknown' || item.state==='ambiguous') {
        stop('⏸ Δεν αναγνωρίστηκε με ασφάλεια η καρδούλα της ιστορίας.');return;
      }
      if (!storyProcessed.has(item.key)) {
        storyProcessed.add(item.key);
        if (item.state==='fresh') {
          const again=instagramStoryCurrent();
          if (again.state!=='fresh' || again.key!==item.key || again.button!==item.button) {
            stop('⏸ Η ιστορία άλλαξε πριν από την καρδούλα.');return;
          }
          item.button.click();
          let ok=false;
          for (let i=0;i<12;i++) {
            await sleep(250);
            if (!running || ownToken!==token) return;
            const current=instagramStoryCurrent();
            if (current.key!==item.key) {
              stop('⏸ Άλλαξε η ιστορία πριν επιβεβαιωθεί το Like.');return;
            }
            if (current.state==='liked') {ok=true;break;}
          }
          if (!ok) {stop('⏸ Δεν επιβεβαιώθηκε το ❤️. Δεν το ξαναπατάω.');return;}
          storyCount++;
          update(storyCount>=state.storyGoal?'✅ Ολοκληρώθηκαν οι ιστορίες':'✓ Instagram Story ❤️');
          if (storyCount>=state.storyGoal) {stop('✅ Ολοκληρώθηκαν οι ιστορίες');return;}
          await sleep(randomDelay());
        } else {
          update('↷ Η ιστορία έχει ήδη ❤️');
        }
      }
      const moved=await advanceInstagramStory(item.key,ownToken);
      if (!running || ownToken!==token) return;
      if (!moved) {
        stop('⏸ Δεν βρέθηκε ή δεν λειτούργησε ασφαλές βελάκι επόμενης ιστορίας.');return;
      }
    }
  }

  // ----------- FACEBOOK STORIES (έως 5 καρδούλες ανά ιστορία) -----------
  function nextLabel(el) {
    const referenced=(el.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean)
      .map(id=>document.getElementById(id)?.textContent||'').join(' ');
    return [el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-tooltip-content'),
      referenced,el.matches('svg')?el.querySelector('title')?.textContent:'',el.getAttribute('alt')]
      .filter(Boolean).some(s=>/^(?:next(?: (?:story|stories|photo|video|card|item|slide|story card|story item))?|forward|go to (?:the )?next (?:story|photo|card|slide)|(?:επόμενο|επόμενη|επόμενες)(?: (?:ιστορία|ιστορίες|φωτογραφία|βίντεο|κάρτα|στοιχείο))?|μετάβαση στην επόμενη ιστορία)$/iu.test(s.trim().replace(/\s+/g,' ')));
  }
  const fbStoryLabel = el => (el?.getAttribute('aria-label') || el?.getAttribute('title') ||
    el?.getAttribute('alt') || el?.getAttribute('data-tooltip-content') || '').trim().toLocaleLowerCase();
  const fbStoryLoveLabel = text => /^(?:love|αγάπη|τέλειο|καρδιά|❤️|♥|send love|react with love|αποστολή αγάπης)$/i.test(text);
  const fbStoryReactedLabel = text => /^(?:remove|change|undo|reacted with|you reacted with) love\b|^(?:αφαίρεση|αλλαγή).*?(?:love|αγάπ|καρδ)/i.test(text);
  function fbStoryCenter(el) {
    const r=el.getBoundingClientRect();
    return {x:(r.left+r.right)/2,y:(r.top+r.bottom)/2};
  }
  function fbStoryHit(button, icon=button) {
    if (!button?.isConnected || !icon?.isConnected ||
        button.closest('#social-like-panel-3in1,article,[data-ad-rendering-role="like_button"]') ||
        button.matches('[aria-disabled="true"],[disabled]')) return false;
    const r=icon.getBoundingClientRect();
    if (r.width<8 || r.height<8 || r.width>130 || r.height>130) return false;
    const {x,y}=fbStoryCenter(icon);
    if (x<=2 || x>=innerWidth-2 || y<=2 || y>=innerHeight-2) return false;
    const hit=document.elementFromPoint(x,y);
    return !!hit && (hit===button || button.contains(hit));
  }
  function fbStoryMediaSignature() {
    const media=[...document.querySelectorAll('video,img,[role="img"]')].filter(el=>{
      if (el.closest('#social-like-panel-3in1,article')) return false;
      const r=el.getBoundingClientRect();
      return r.width>145 && r.height>165 && r.top<innerHeight && r.bottom>0 &&
        Math.abs((r.left+r.right)/2-innerWidth/2)<innerWidth*0.33;
    }).sort((a,b)=>{
      const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();
      return (y.width*y.height)-(x.width*x.height);
    });
    for (const el of media) {
      const src=el.currentSrc || el.getAttribute('src') || el.getAttribute('poster') || '';
      if (src) return 'media:'+src.slice(0,550);
      const image=getComputedStyle(el).backgroundImage;
      if (image && image!=='none' && /url\(/i.test(image)) return 'background:'+image.slice(0,550);
    }
    const backgrounds=[...document.querySelectorAll('[style*="background"], [data-visualcompletion="media-vc-image"]')]
      .filter(el=>!el.closest('#social-like-panel-3in1,article'))
      .filter(el=>{
        const r=el.getBoundingClientRect();
        return r.width>190 && r.height>230 && r.top<innerHeight && r.bottom>0 &&
          Math.abs((r.left+r.right)/2-innerWidth/2)<innerWidth*0.28;
      }).sort((a,b)=>{
        const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();
        return (y.width*y.height)-(x.width*x.height);
      });
    for (const el of backgrounds.slice(0,35)) {
      const image=getComputedStyle(el).backgroundImage;
      if (image && /url\(/i.test(image)) return 'background:'+image.slice(0,550);
    }
    return '';
  }
  function fbStoryPathId() {
    const match=location.pathname.match(/^\/stories\/[^/]+\/([^/]+)\/?$/i);
    if (!match) return '';
    let id;
    try { id=decodeURIComponent(match[1]); } catch (_) { return ''; }
    return /^(?:\d{5,30}|(?:Uzpf|U3Rvcnk|c3Rvcnk)[A-Za-z0-9_+\/=:-]{8,240})$/.test(id) ? id : '';
  }
  function fbStoryLegacyIdentity() {
    const params=new URLSearchParams(location.search);
    const storyId=['story_fbid','story_id','storyID'].map(k=>params.get(k)).find(v=>v && /^[\w:-]{5,160}$/.test(v));
    if (storyId) return location.pathname + '|story:' + storyId;
    const pathId=fbStoryPathId();
    if (pathId) {
      const prefix=location.pathname+'|visual:';
      if ([...fbStoryAttempted,...fbStoryProcessed].some(k=>typeof k==='string' && k.startsWith(prefix))) {
        const media=fbStoryMediaSignature();
        const legacy=media && prefix+media;
        if (legacy && (fbStoryAttempted.has(legacy) || fbStoryProcessed.has(legacy))) return legacy;
        const prior=[...fbStoryAttempted,...fbStoryProcessed].find(k=>typeof k==='string' && k.startsWith(prefix));
        if (prior) return prior;
      }
      return location.pathname+'|story:'+pathId;
    }
    const media=fbStoryMediaSignature();
    return media ? location.pathname+'|visual:'+media : null;
  }
  function fbStoryHeaderIdentity() {
    const tracks=[...document.querySelectorAll('.x1ahlmzr')].filter(el=>{
      if (el.closest('#social-like-panel-3in1,[aria-hidden="true"],[hidden]')) return false;
      const r=el.getBoundingClientRect();
      const cs=getComputedStyle(el);
      return r.width>=10 && r.height>=1 && r.height<=12 && r.top>=0 &&
        r.bottom<innerHeight*.22 && r.left>=0 && r.right<=innerWidth &&
        cs.visibility==='visible' && cs.display!=='none';
    });
    const groups=new Map();
    for (const track of tracks) {
      const fill=track.querySelector('[style*="width"]');
      const m=fill?.style.width.match(/^([\d.]+)%$/);
      if (!m) continue;
      const group=track.parentElement;
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push({track,fill,percent:Number(m[1])});
    }
    const candidates=[];
    for (const [group,bars] of groups) {
      const r=group.getBoundingClientRect();
      if (r.width<120 || Math.abs((r.left+r.right)/2-innerWidth/2)>innerWidth*.4) continue;
      bars.sort((a,b)=>a.track.getBoundingClientRect().left-b.track.getBoundingClientRect().left);
      const index=bars.findIndex(b=>b.percent<100);
      if(index<0 || bars.slice(index+1).some(b=>b.percent>0.5) || (index>0 && bars[index].percent===0)) continue;
      let owner='';
      for(let root=group,depth=0;root && depth<9;root=root.parentElement,depth++) {
        const times=[...root.querySelectorAll('abbr[aria-label]')].filter(el=>{
          const t=el.getBoundingClientRect();
          return t.width>0 && t.height>0 && t.top>=r.top-4 && t.top<=r.bottom+100 && t.left>=r.left-8 && t.right<=r.right+8;
        });
        if(times.length!==1) continue;
        const t=times[0].getBoundingClientRect();
        const links=[...root.querySelectorAll('a[href]')].filter(el=>{
          const q=el.getBoundingClientRect();
          return !!el.textContent.trim() && q.width>0 && q.height>0 && Math.abs(q.top-t.top)<30 && q.left>=r.left-8 && q.right<=t.left+8;
        });
        const paths=[...new Set(links.map(el=>{
          try {const u=new URL(el.href,location.href); if(u.origin!==location.origin) return ''; return u.pathname==='\/profile.php' ? u.pathname+'?id='+ (u.searchParams.get('id')||'') : u.pathname.replace(/\/$/,'');} catch(_){return '';}
        }).filter(v=>v && v!=='/' && !/^\/(?:stories|watch|reel|events)(?:\/|$)/.test(v)))];
        if(paths.length===1){owner=paths[0];break;}
      }
      if(owner) candidates.push('header:'+encodeURIComponent(owner)+'|slot:'+index+'/'+bars.length);
    }
    return [...new Set(candidates)].length===1 ? candidates[0] : '';
  }
  let fbStoryHeaderAvailable=false;
  function fbStoryIdentity() {
    const header=fbStoryHeaderIdentity();
    if(header) {fbStoryHeaderAvailable=true;return header;}
    return fbStoryHeaderAvailable ? null : fbStoryLegacyIdentity();
  }
  const fbStoryHeaderConfirmed=new Set();
  function fbStoryDistinct(oldKey,newKey) {
    if(!oldKey || !newKey || oldKey===newKey) return false;
    if(oldKey.startsWith('header:')!==newKey.startsWith('header:')) return false;
    if(oldKey.startsWith('header:')) return oldKey.replace(/\/\d+$/,'')!==newKey.replace(/\/\d+$/,'');
    return true;
  }
  function fbStoryReactionCandidates() {
    if (!facebookStoryRoute()) return [];
    const icons=[...document.querySelectorAll(
      '[role="button"][aria-label],button[aria-label],[role="button"][title],button[title],'+
      'svg[aria-label],svg[title],img[alt],[data-tooltip-content]'
    )];
    const buttons=new Map();
    for (const icon of icons) {
      if (!fbStoryLoveLabel(fbStoryLabel(icon))) continue;
      const button=icon.closest('button,[role="button"]');
      if (!button || !fbStoryHit(button,icon)) continue;
      const {y}=fbStoryCenter(icon);
      if (y<innerHeight*.52) continue;
      if (!buttons.has(button)) buttons.set(button,{button,icon});
    }
    return [...buttons.values()];
  }
  function fbStoryAlreadyReacted() {
    return [...document.querySelectorAll('[role="button"],[aria-label],[title]')].some(el=>{
      if (el.closest('#social-like-panel-3in1,article')) return false;
      const l=fbStoryLabel(el);
      if (fbStoryReactedLabel(l)) return fbStoryHit(el);
      if (fbStoryLoveLabel(l)) {
        const button=el.closest('button,[role="button"]');
        return !!button && button.getAttribute('aria-pressed')==='true' && fbStoryHit(button,el);
      }
      return false;
    });
  }
  function fbStoryCurrent(ignoreAlreadyReacted = false) {
    if (!facebookStoryRoute()) return {state:'no-viewer'};
    const key=fbStoryIdentity();
    if (!key) return {state:'unknown',reason:'Δεν βρέθηκε αναγνωριστικό ιστορίας ή κεντρική εικόνα/βίντεο.'};
    if (!ignoreAlreadyReacted && (
      fbStoryProcessed.has(key) || fbStoryAttempted.has(key) || fbStoryAlreadyReacted() ||
      (key.startsWith('header:') && !fbStoryHeaderConfirmed.has(key) && fbStoryAttempted.has(fbStoryLegacyIdentity()))
    )) {
      return {state:'seen',key};
    }
    const candidates=fbStoryReactionCandidates();
    if (candidates.length!==1) return {state:'unknown',key,
      reason:candidates.length===0 ? 'Δεν βρέθηκε ορατό, επισημασμένο κουμπί ❤️ Love.' :
        'Βρέθηκαν πολλά κουμπιά Love και δεν είναι σαφές ποιο ανήκει στην ιστορία.'};
    return {state:'fresh',key,button:candidates[0].button,icon:candidates[0].icon};
  }
  function fbStoryDiagnostic(story) {
    const buttons=[...document.querySelectorAll('button,[role="button"]')];
    const names=buttons.map(fbStoryLabel).filter(l =>
      /love|heart|react|emoji|αγάπ|καρδ|τέλειο/i.test(l)).slice(0,15);
    console.info('Facebook Stories diagnosis:',{
      reason:story.reason || 'unknown', storyIdKnown:!!fbStoryIdentity(),
      loveCandidates:fbStoryReactionCandidates().length,
      relevantLabels:names
    });
  }
  function fbStoryNext() {
    if (!facebookStoryRoute()) return {reason:'Έκλεισε η προβολή ιστοριών.'};
    const found=new Set();
    const controls=document.querySelectorAll('button,[role="button"],svg[aria-label],svg[title],svg:has(title),[data-tooltip-content],[aria-labelledby],img[alt]');
    for (const icon of controls) {
      if (!nextLabel(icon)) continue;
      const button=icon.closest('button,[role="button"]');
      if (!button || !(button instanceof HTMLElement) || !button.isConnected ||
          button.closest('#social-like-panel-3in1,article,a,[role="link"],[hidden],[inert],[aria-hidden="true"]') ||
          button.matches('[disabled],[aria-disabled="true"]')) continue;
      const r=button.getBoundingClientRect();
      if (r.width<8 || r.height<8 || r.width>130 || r.height>130 ||
          r.left<0 || r.right>innerWidth || r.top<0 || r.bottom>innerHeight) continue;
      if ((r.top+r.bottom)/2<innerHeight*.18 || (r.top+r.bottom)/2>innerHeight*.82) continue;
      let visible=true;
      for (let el=button;el;el=el.parentElement) {
        const style=getComputedStyle(el);
        if (style.display==='none' || style.visibility!=='visible' || Number(style.opacity)===0) {visible=false;break;}
      }
      if (!visible) continue;
      const hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
      if (hit?.closest('#social-like-panel-3in1')) continue;
      found.add(button);
    }
    if (found.size!==1) return {reason:found.size ? 'Βρέθηκαν πολλαπλά ορατά κουμπιά Next.' : 'Δεν βρέθηκε ορατό κουμπί με ετικέτα Next story.'};
    return {button:[...found][0]};
  }
  async function advanceFacebookStory(oldKey,ownToken) {
    let reason='Δεν βρέθηκε ορατό Next story.';
    for (let i=0;i<24;i++) {
      if (!running || ownToken!==token || !facebookStoryRoute()) return {ok:false,reason:'Η λειτουργία σταμάτησε ή έκλεισε η ιστορία.'};
      const key=fbStoryIdentity();
      if (fbStoryDistinct(oldKey,key)) {
        await sleep(260);
        if (!running || ownToken!==token) return {ok:false,reason:'Η λειτουργία σταμάτησε.'};
        if(fbStoryIdentity()===key) {
          await sleep(260);
          if(!running || ownToken!==token) return {ok:false,reason:'Η λειτουργία σταμάτησε.'};
          if(fbStoryIdentity()===key) {fbStoryHeaderConfirmed.add(key);return {ok:true};}
        }
        continue;
      }
      const next=fbStoryNext();
      reason=next.reason||reason;
      if (next.button) {
        const check=fbStoryNext();
        if (fbStoryIdentity()!==oldKey || check.button!==next.button) {await sleep(170);continue;}
        const identity='fn'+Math.random().toString(36).slice(2,12)+Date.now().toString(36);
        next.button.setAttribute('data-social-like-fb-next-id',identity);
        next.button.setAttribute('data-social-like-fb-next-url',location.href);
        try { await fbDebugInput('storyNext',undefined,undefined,identity); }
        catch(err) {return {ok:false,reason:'Δεν επιβεβαιώθηκε ασφαλές Next: '+String(err?.message||err).slice(0,150)};}
        finally {
          next.button.removeAttribute('data-social-like-fb-next-id');
          next.button.removeAttribute('data-social-like-fb-next-url');
        }
        let candidate=null, samples=0;
        for (let j=0;j<35;j++) {
          await sleep(260);
          if (!running || ownToken!==token || !facebookStoryRoute()) return {ok:false,reason:'Έκλεισε η προβολή μετά το Next.'};
          const now=fbStoryIdentity();
          if (!fbStoryDistinct(oldKey,now)) {candidate=null;samples=0;continue;}
          if(now===candidate) samples++; else {candidate=now;samples=1;}
          if(samples>=3) {fbStoryHeaderConfirmed.add(now);return {ok:true};}
        }
        return {ok:false,reason:'Στάλθηκε ένα κλικ Next, αλλά δεν επιβεβαιώθηκε νέα ιστορία. Προχώρησε χειροκίνητα και πάτησε Start. Δεν έγινε δεύτερο πάτημα.'};
      }
      await sleep(250);
    }
    return {ok:false,reason};
  }

  async function sendSingleFbStoryLoveClick(storyKey, ownToken) {
    const current = fbStoryCurrent(true);
    if (current.state === 'no-viewer') {
      return { ok: false, fatal: true, reason: 'Έκλεισε η ιστορία Facebook.' };
    }
    if (current.key && current.key !== storyKey) {
      return { ok: false, stopLoop: true, reason: 'Η ιστορία άλλαξε κατά τη διάρκεια των κλικ.' };
    }
    if (current.state !== 'fresh' || !current.button || !current.icon) {
      return { ok: false, stopLoop: false, reason: current.reason || 'Δεν βρέθηκε διαθέσιμο κουμπί Love.' };
    }
    const identity = 'fs' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    current.button.setAttribute('data-social-like-fb-story-id', identity);
    current.icon.setAttribute('data-social-like-fb-story-icon-id', identity);
    try {
      if (!fbStoryHit(current.button, current.icon)) {
        return { ok: false, stopLoop: false, reason: 'Το Love μετακινήθηκε ή καλύφθηκε.' };
      }
      if (fbStoryIdentity() !== storyKey) {
        return { ok: false, stopLoop: true, reason: 'Η ιστορία άλλαξε πριν από το κλικ.' };
      }
      await fbDebugInput('storyLove', undefined, undefined, identity);
      if (!running || ownToken !== token) {
        return { ok: false, fatal: true, reason: 'Η λειτουργία σταμάτησε.' };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        stopLoop: false,
        reason: String(err?.message || err || 'Άγνωστη αιτία').slice(0, 190)
      };
    } finally {
      current.icon.removeAttribute('data-social-like-fb-story-icon-id');
      current.button.removeAttribute('data-social-like-fb-story-id');
    }
  }

  async function runFacebookStories(ownToken) {
    if (!facebookStoryRoute()) {stop('📷 Άνοιξε πρώτα μια ιστορία στο Facebook.');return;}
    update('⏳ Σύνδεση Debugger και σταθεροποίηση ιστορίας...');
    try {
      await fbDebugInput('prepareStory');
    } catch (err) {
      if (running && ownToken===token) stop('⏸ Αποτυχία σύνδεσης Debugger: '+String(err?.message || err));
      return;
    }
    if (!running || ownToken!==token) return;
    let stable=0;
    let previous='';
    for (let i=0; i<20 && stable<3; i++) {
      await sleep(100);
      if (!running || ownToken!==token) return;
      if (!facebookStoryRoute()) {stop('⏸ Έκλεισε η ιστορία Facebook.');return;}
      const geometry=[innerWidth,innerHeight,visualViewport?.width,visualViewport?.height,visualViewport?.offsetTop].join('|');
      stable=geometry===previous ? stable+1 : 0;
      previous=geometry;
    }
    if (stable<3) {stop('⏸ Η προβολή δεν σταθεροποιήθηκε. Δεν έγινε κλικ.');return;}

    while (running && ownToken===token && fbStoryCount<state.fbStoryGoal) {
      let story=fbStoryCurrent(false);
      for (let i=0; i<12 && story.state==='unknown'; i++) {
        await sleep(200);
        if (!running || ownToken!==token) return;
        story=fbStoryCurrent(false);
      }
      if (story.state==='no-viewer') {stop('⏸ Έκλεισε η ιστορία Facebook.');return;}
      if (story.state==='unknown') {
        fbStoryDiagnostic(story);
        stop('⏸ Ιστορία Facebook: '+story.reason+'\nΔεν έγινε κλικ.');return;
      }
      if (story.state==='fresh') {
        await sleep(220);
        if (!running || ownToken!==token) return;
        const again=fbStoryCurrent(false);
        if (again.state!=='fresh' || again.key!==story.key || again.button!==story.button) {
          stop('⏸ Η ιστορία άλλαξε πριν από την αντίδραση.');return;
        }

        fbStoryProcessed.add(story.key);
        rememberFacebookStory(story.key);

        let sentHearts = 0;
        let lastFailure = '';
        for (let h = 1; h <= FB_STORY_HEARTS_PER_STORY; h++) {
          if (!running || ownToken!==token) return;
          update(`❤️ Αποστολή καρδούλας ${h}/${FB_STORY_HEARTS_PER_STORY} στην ιστορία...`);
          const res = await sendSingleFbStoryLoveClick(story.key, ownToken);
          if (!running || ownToken!==token) return;
          if (res.fatal) {
            stop('⏸ ' + res.reason);
            return;
          }
          if (res.ok) {
            sentHearts++;
          } else {
            lastFailure = res.reason;
            if (res.stopLoop || sentHearts === 0) break;
            // Αν έχουν ήδη σταλεί >= 1 καρδούλες στην ίδια ιστορία και το UI
            // μπλοκάρει επόμενο κλικ, σταματάμε τα υπόλοιπα κλικ αυτής της ιστορίας
            // και προχωράμε κανονικά στην επόμενη.
            break;
          }
          if (h < FB_STORY_HEARTS_PER_STORY) {
            await sleep(220);
          }
        }

        if (sentHearts === 0) {
          stop('⏸ Δεν έγινε ασφαλές πάτημα Love στην ιστορία.\nΑιτία: '+lastFailure+'\nΓια λόγους ασφαλείας σταμάτησε.');
          return;
        }

        fbStoryCount++;
        update(`❤️ ${sentHearts}/${FB_STORY_HEARTS_PER_STORY} πατήματα Love`);
        if (fbStoryCount>=state.fbStoryGoal) {stop('✅ Ολοκληρώθηκε');return;}
        await sleep(randomDelay());
      } else {
        fbStoryProcessed.add(story.key);
        update('↷ Ιστορία με προηγούμενη αντίδραση/προσπάθεια');
      }
      const moved=await advanceFacebookStory(story.key,ownToken);
      if (!running || ownToken!==token) return;
      if (!moved.ok) {stop('⏸ Next ιστορίας Facebook: '+moved.reason);return;}
    }
  }

  // ----------- Compact panel -----------
  const shell = document.createElement("section");
  shell.id = "social-like-panel-3in1";
  Object.assign(shell.style, {
    position: "fixed", right: "16px", bottom: "16px", zIndex: "2147483647",
    boxSizing: "border-box", color: "#fff", background: "#191a23",
    border: "1px solid #3d5578", borderRadius: "12px",
    boxShadow: "0 8px 25px rgba(0,0,0,.55), 0 0 12px rgba(46,144,255,.10)",
    font: "12px Arial, sans-serif", userSelect: "none"
  });
  const bubble = document.createElement("button");
  bubble.type = "button";
  bubble.title = "Άνοιγμα Compact — σύρε για μετακίνηση";
  bubble.setAttribute("aria-label", "Άνοιγμα Compact panel");
  Object.assign(bubble.style, {
    width: "62px", height: "62px", border: "0", borderRadius: "50%",
    background: "#1b1b22", color: "white", cursor: "grab", touchAction: "none",
    display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
    gap: "2px", padding: "3px", font: "bold 11px Arial, sans-serif", whiteSpace: "nowrap"
  });
  const bubbleIcon = document.createElement("span");
  bubbleIcon.textContent = PLATFORM.symbol;
  bubbleIcon.style.fontSize = "19px";
  const bubbleCount = document.createElement("span");
  bubbleCount.style.fontSize = "10px";
  bubbleCount.style.fontVariantNumeric = "tabular-nums";
  bubble.append(bubbleIcon, bubbleCount);

  const expanded = document.createElement("div");
  Object.assign(expanded.style, {
    width: "228px", maxWidth: "calc(100vw - 12px)", padding: "10px",
    boxSizing: "border-box", display: "flex", flexDirection: "column",
    gap: "7px", textAlign: "center"
  });
  const header = document.createElement("div");
  Object.assign(header.style, {
    display: "flex", justifyContent: "space-between", alignItems: "center",
    cursor: "grab", touchAction: "none", paddingBottom: "5px",
    borderBottom: "1px solid #454c62", fontWeight: "bold"
  });
  const headerTitle = document.createElement("span");
  headerTitle.textContent = `${PLATFORM.symbol} ${PLATFORM.label} v${chrome.runtime.getManifest().version}`;
  headerTitle.style.fontSize = "12px";
  const miniButton = document.createElement("button");
  miniButton.type = "button";
  miniButton.textContent = "−";
  miniButton.title = "Μικρό κυκλικό εικονίδιο (Mini)";
  miniButton.setAttribute("aria-label", "Μικρό κυκλικό εικονίδιο");
  Object.assign(miniButton.style, {
    width: "26px", height: "24px", background: "#33384b", color: "white",
    border: "1px solid #606a80", padding: "0", borderRadius: "6px",
    cursor: "pointer", font: "bold 19px Arial"
  });
  // Appearance only: factory values reproduce the original v4.1 styling.
  const themeKey = 'socialLikePanel.appearance.v2';
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  const factoryAppearance = Object.freeze({theme:'dark',size:100,bold:true,transparent:0,blur:0,buttons:'solid',accent:'original',locked:false,dynamic:false,animations:false});
  const accents = ['original','#38bdf8','#22c55e','#a855f7','#f43f5e','#f59e0b','#9ca3af'];
  const clampAppearance = (v, fallback, min, max, step) => typeof v==='number' && Number.isFinite(v) ? Math.min(max,Math.max(min,Math.round(v/step)*step)) : fallback;
  function normalizeAppearance(v) {
    v = v && typeof v==='object' ? v : {};
    return {
      theme:['dark','light','system'].includes(v.theme)?v.theme:'dark',
      size:clampAppearance(v.size,100,60,150,5),
      bold:typeof v.bold==='boolean'?v.bold:true,
      transparent:clampAppearance(v.transparent,0,0,100,5),
      blur:clampAppearance(v.blur,0,0,20,1),
      buttons:['solid','outline','minimal'].includes(v.buttons)?v.buttons:'solid',
      accent:accents.includes(v.accent)?v.accent:'original',
      locked:v.locked===true,dynamic:v.dynamic===true,animations:v.animations===true
    };
  }
  let appearance = {...factoryAppearance};
  let themeRevision=0;
  const themeButton=document.createElement('button');
  themeButton.type='button'; themeButton.className='slp-header-button slp-gear'; themeButton.textContent='⚙';
  themeButton.title='Ρυθμίσεις εμφάνισης'; themeButton.setAttribute('aria-label','Ρυθμίσεις εμφάνισης');
  themeButton.setAttribute('aria-expanded','false'); themeButton.setAttribute('aria-controls','slp-theme-settings');
  miniButton.classList.add('slp-header-button');
  // × hides this panel only in the current page instance; F5 re-creates it.
  // Never save a "closed" flag, so every platform/tab remains independent.
  const closePanelButton = document.createElement('button');
  closePanelButton.type = 'button';
  closePanelButton.textContent = '×';
  closePanelButton.className = 'slp-header-button slp-close-panel';
  closePanelButton.title = 'Κλείσιμο μέχρι την ανανέωση (F5)';
  closePanelButton.setAttribute('aria-label', 'Κλείσιμο πάνελ μέχρι την ανανέωση της σελίδας');
  const headerActions=document.createElement('div'); headerActions.className='slp-header-actions';
  headerActions.append(themeButton,miniButton,closePanelButton); header.append(headerTitle,headerActions);
  const themeSettings=document.createElement('div'); themeSettings.id='slp-theme-settings'; themeSettings.hidden=true;
  const heading=document.createElement('div'); heading.className='slp-settings-heading';
  const headingText=document.createElement('span');headingText.textContent='Εξατομίκευση';
  const closeSettings=document.createElement('button');closeSettings.type='button';closeSettings.className='slp-settings-close';closeSettings.textContent='×';closeSettings.title='Κλείσιμο ρυθμίσεων';closeSettings.setAttribute('aria-label','Κλείσιμο ρυθμίσεων');closeSettings.addEventListener('click',()=>{showAppearance(false);themeButton.focus();});
  heading.append(headingText,closeSettings);themeSettings.append(heading);
  const syncControls=[];
  const personalTabs=document.createElement('div'); personalTabs.className='slp-personal-tabs'; themeSettings.append(personalTabs);
  const pages={}; const tabButtons={};
  for(const [key,label] of [['styles','Στυλ'],['appearance','Εμφάνιση'],['extras','Επιπλέον']]) {
    const b=document.createElement('button');b.type='button';b.textContent=label;b.className='slp-personal-tab';
    b.addEventListener('click',()=>selectPersonalTab(key));personalTabs.append(b);tabButtons[key]=b;
    const page=document.createElement('div');page.className='slp-personal-page';themeSettings.append(page);pages[key]=page;
  }
  function selectPersonalTab(key){for(const k of Object.keys(pages)){pages[k].hidden=k!==key;tabButtons[k].setAttribute('aria-pressed',String(k===key));}requestAnimationFrame(clampPanelAppearance);}
  let sectionParent=pages.appearance;
  function uiButton(parent,label,action,cls=''){const b=document.createElement('button');b.type='button';b.textContent=label;b.className=cls;b.addEventListener('click',action);parent.append(b);return b;}
  const visualKeys=['theme','size','bold','transparent','blur','buttons','accent'];
  const visualOnly=v=>Object.fromEntries(visualKeys.map(k=>[k,normalizeAppearance(v)[k]]));
  const presets=[
    ['Classic',{...factoryAppearance}],
    ['Minimal',{theme:'dark',size:90,bold:false,transparent:55,blur:4,buttons:'minimal',accent:'#38bdf8'}],
    ['Premium Glass',{theme:'dark',size:100,bold:true,transparent:40,blur:12,buttons:'outline',accent:'#38bdf8'}],
    ['Neon',{theme:'dark',size:100,bold:true,transparent:20,blur:8,buttons:'outline',accent:'#a855f7'}],
    ['Snow',{theme:'light',size:100,bold:false,transparent:10,blur:6,buttons:'solid',accent:'#38bdf8'}],
    ['Stealth',{theme:'dark',size:80,bold:false,transparent:70,blur:2,buttons:'minimal',accent:'#9ca3af'}]
  ];
  let previousAppearance=null;
  let favorites=[null,null,null];let favoritesRevision=0;
  const favoritesKey='socialLikePanel.appearance.favorites.v1';
  function normalizeFavorites(v){return Array.from({length:3},(_,i)=>v?.[i]&&typeof v[i]==='object'&&!Array.isArray(v[i])?visualOnly(v[i]):null);}
  function cacheFavorites(){try{localStorage.setItem(favoritesKey,JSON.stringify(favorites));}catch(_){} }
  function saveFavorites(){favoritesRevision++;cacheFavorites();if(chrome?.storage?.local)void chrome.storage.local.set({[favoritesKey]:favorites}).catch(()=>{});for(const fn of syncControls)fn();}
  function applyChoice(patch){previousAppearance={...appearance};changeAppearance(patch);}
  function randomAppearance(){const pick=a=>a[Math.floor(Math.random()*a.length)];const base=visualOnly(pick(presets)[1]);return {...base,size:pick([80,85,90,95,100,105,110]),transparent:pick([15,25,35,45,55,65]),blur:pick([0,3,6,9,12]),accent:pick(accents.slice(1)),bold:pick([true,false])};}
  const presetGrid=document.createElement('div');presetGrid.className='slp-presets';pages.styles.append(presetGrid);
  for(const [name,preset] of presets){const b=uiButton(presetGrid,name,()=>applyChoice(visualOnly(preset)),'slp-preset');b.style.setProperty('--preset-color',preset.accent==='original'?'#1569ad':preset.accent);syncControls.push(()=>b.setAttribute('aria-pressed',String(JSON.stringify(visualOnly(appearance))===JSON.stringify(visualOnly(preset)))));}
  const quick=document.createElement('div');quick.className='slp-choice-list';pages.styles.append(quick);
  uiButton(quick,'⇄ Τυχαίο στυλ',()=>applyChoice(randomAppearance()),'slp-choice');
  const undoButton=uiButton(quick,'↶ Αναίρεση',()=>{if(previousAppearance){const p=previousAppearance;previousAppearance=null;changeAppearance(p);}},'slp-choice');syncControls.push(()=>{undoButton.disabled=!previousAppearance;});
  const favTitle=document.createElement('div');favTitle.className='slp-setting-label';favTitle.textContent='Αγαπημένα στυλ';pages.styles.append(favTitle);
  for(let i=0;i<3;i++){const r=document.createElement('div');r.className='slp-choice-list';pages.styles.append(r);const load=uiButton(r,'',()=>{if(favorites[i])applyChoice(favorites[i]);},'slp-choice');const save=uiButton(r,'Αποθ.',()=>{favorites[i]=visualOnly(appearance);saveFavorites();});save.title='Αποθήκευση ή αντικατάσταση εμφάνισης στη θέση '+(i+1);const del=uiButton(r,'×',()=>{favorites[i]=null;saveFavorites();});del.title='Διαγραφή αγαπημένου '+(i+1);syncControls.push(()=>{load.textContent='★ '+(i+1)+(favorites[i]?'':' · Κενό');load.disabled=!favorites[i];del.disabled=!favorites[i];});}
  try{favorites=normalizeFavorites(JSON.parse(localStorage.getItem(favoritesKey)||'null'));}catch(_){}
  if(chrome?.storage?.local){const rev=favoritesRevision;void chrome.storage.local.get(favoritesKey).then(result=>{if(rev!==favoritesRevision||!result?.[favoritesKey])return;favorites=normalizeFavorites(result[favoritesKey]);cacheFavorites();for(const fn of syncControls)fn();}).catch(()=>{});}

  function section(title) {
    const box=document.createElement('div');box.className='slp-settings-section';
    const caption=document.createElement('div');caption.className='slp-setting-label';caption.textContent=title;
    box.append(caption);sectionParent.append(box);return box;
  }
  function choices(title,key,options) {
    const box=section(title);const list=document.createElement('div');list.className='slp-choice-list';list.setAttribute('role','group');list.setAttribute('aria-label',title);
    for(const [value,label] of options){const b=document.createElement('button');b.type='button';b.className='slp-choice';b.textContent=label;
      b.addEventListener('click',()=>changeAppearance({[key]:value}));syncControls.push(()=>b.setAttribute('aria-pressed',String(appearance[key]===value)));list.append(b);}
    box.append(list);
  }
  function range(title,key,min,max,step,suffix) {
    const box=section(title),label=box.firstElementChild,output=document.createElement('span'); output.className='slp-value';label.append(output);
    const input=document.createElement('input');input.type='range';input.min=String(min);input.max=String(max);input.step=String(step);input.setAttribute('aria-label',title);
    input.addEventListener('input',()=>changeAppearance({[key]:Number(input.value)}));
    syncControls.push(()=>{input.value=String(appearance[key]);output.textContent=appearance[key]+suffix;});box.append(input);
  }
  choices('Α. Θέμα','theme',[['dark','Dark'],['light','Light'],['system','Auto']]);
  range('Β. Μέγεθος','size',60,150,5,'%');
  choices('Γ. Γράμματα','bold',[[true,'Bold'],[false,'Normal']]);
  range('Δ. Διαφάνεια','transparent',0,100,5,'%');
  range('Ε. Θόλωση','blur',0,20,1,' px');
  choices('Ζ. Κουμπιά','buttons',[['solid','Γεμάτα'],['outline','Περίγραμμα'],['minimal','Minimal']]);
  const colorBox=section('Η. Χρώμα ενεργής επιλογής');const colorList=document.createElement('div');colorList.className='slp-color-list';
  const colorNames=['Αρχικό μπλε','Γαλάζιο','Πράσινο','Μωβ','Ροζ','Πορτοκαλί','Γκρι'];
  accents.forEach((value,i)=>{const b=document.createElement('button');b.type='button';b.className='slp-color';b.style.setProperty('--swatch',value==='original'?'#1569ad':value);b.title=colorNames[i];b.setAttribute('aria-label',colorNames[i]);b.addEventListener('click',()=>changeAppearance({accent:value}));syncControls.push(()=>{const selected=appearance.accent===value;b.setAttribute('aria-pressed',String(selected));b.textContent=selected?'✓':'';});colorList.append(b);}); colorBox.append(colorList);
  sectionParent=pages.extras;
  choices('Κλείδωμα θέσης','locked',[[false,'Off'],[true,'On']]);
  choices('Δυναμική διαφάνεια','dynamic',[[false,'Off'],[true,'On']]);
  choices('Κινήσεις / Animations','animations',[[false,'Off'],[true,'On']]);
  const transfer=section('Μεταφορά εμφάνισης');const transferRow=document.createElement('div');transferRow.className='slp-choice-list';transfer.append(transferRow);
  const transferStatus=document.createElement('div');transferStatus.className='slp-settings-note';transferStatus.setAttribute('role','status');transfer.append(transferStatus);
  const importer=document.createElement('input');importer.type='file';importer.accept='.json,application/json';importer.hidden=true;transfer.append(importer);
  uiButton(transferRow,'Export',()=>{const blob=new Blob([JSON.stringify({format:'SocialLikePanelAppearance',version:1,appearance:normalizeAppearance(appearance),favorites},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='social-like-panel-appearance.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);transferStatus.textContent='Η εμφάνιση εξήχθη.';},'slp-choice');
  uiButton(transferRow,'Import',()=>importer.click(),'slp-choice');
  importer.addEventListener('change',async()=>{const file=importer.files?.[0];importer.value='';if(!file)return;try{if(file.size>65536)throw Error();const data=JSON.parse(await file.text());if(data?.format!=='SocialLikePanelAppearance'||data.version!==1||!data.appearance||typeof data.appearance!=='object'||Array.isArray(data.appearance)||!visualKeys.every(k=>Object.hasOwn(data.appearance,k)))throw Error();applyChoice(normalizeAppearance(data.appearance));if(Array.isArray(data.favorites)){favorites=normalizeFavorites(data.favorites);saveFavorites();}transferStatus.textContent='Η εμφάνιση εισήχθη.';}catch(_){transferStatus.textContent='Μη έγκυρο αρχείο εμφάνισης.';}});
  const resetAppearance=document.createElement('button');resetAppearance.type='button';resetAppearance.className='slp-reset-appearance';resetAppearance.textContent='↻ Επαναφορά εμφάνισης v4.1';resetAppearance.addEventListener('click',()=>applyChoice({...factoryAppearance}));themeSettings.append(resetAppearance);
  const note=document.createElement('div');note.className='slp-settings-note';note.textContent='Αποθήκευση αυτόματα · Μόνο εμφάνιση';themeSettings.append(note);
  function clampPanelAppearance(){if(!shell.isConnected)return;const r=shell.getBoundingClientRect();if(shell.style.left)position(r.left,r.top);}
  function applyTheme(value) {
    appearance=normalizeAppearance(value);
    const resolved=appearance.theme==='system'?(systemTheme.matches?'dark':'light'):appearance.theme;
    Object.assign(shell.dataset,{slpTheme:resolved,slpBold:String(appearance.bold),slpButtons:appearance.buttons,slpCustomAccent:String(appearance.accent!=='original'),slpTransparent:String(appearance.transparent>0),slpBlur:String(appearance.blur>0),slpLocked:String(appearance.locked),slpDynamic:String(appearance.dynamic),slpAnimations:String(appearance.animations)});
    shell.style.setProperty('--slp-alpha',String(1-appearance.transparent/100));shell.style.setProperty('--slp-blur',appearance.blur+'px');shell.style.setProperty('--slp-accent',appearance.accent==='original'?(resolved==='dark'?'#1569ad':'#1265aa'):appearance.accent);
    shell.style.setProperty('--slp-accent-text',appearance.accent==='original'?(resolved==='dark'?'#60c5ff':'#1265aa'):appearance.accent);
    shell.style.setProperty('--slp-scale',String(appearance.size/100));
    for(const fn of syncControls)fn();
    requestAnimationFrame(clampPanelAppearance);
  }
  function cacheAppearance(){try{localStorage.setItem(themeKey,JSON.stringify(appearance));}catch(_){} }
  function changeAppearance(patch){themeRevision++;applyTheme({...appearance,...patch});cacheAppearance();if(chrome?.storage?.local)void chrome.storage.local.set({[themeKey]:appearance}).catch(()=>{});}
  function onSystemTheme(){if(appearance.theme==='system')applyTheme(appearance);}
  function onThemeStorage(changes,area){if(area!=='local')return;if(changes[themeKey]){themeRevision++;applyTheme(changes[themeKey].newValue);cacheAppearance();}if(changes[favoritesKey]){favoritesRevision++;favorites=normalizeFavorites(changes[favoritesKey].newValue);cacheFavorites();for(const fn of syncControls)fn();}}
  try{const cached=JSON.parse(localStorage.getItem(themeKey)||'null');if(cached)appearance=normalizeAppearance(cached);}catch(_){}
  selectPersonalTab('styles');applyTheme(appearance);systemTheme.addEventListener('change',onSystemTheme);
  if(chrome?.storage?.local){const revision=themeRevision;void chrome.storage.local.get(themeKey).then(result=>{if(revision!==themeRevision||!shell.isConnected)return;if(result?.[themeKey]){applyTheme(result[themeKey]);cacheAppearance();}}).catch(()=>{});chrome.storage.onChanged.addListener(onThemeStorage);}
  function showAppearance(open){themeSettings.hidden=!open;themeButton.setAttribute('aria-expanded',String(open));requestAnimationFrame(clampPanelAppearance);}
  themeButton.addEventListener('click',()=>showAppearance(themeSettings.hidden));
  themeSettings.addEventListener('keydown',e=>{if(e.key==='Escape'){showAppearance(false);themeButton.focus();}});

  const settingsRow = document.createElement("div");
  Object.assign(settingsRow.style, { display: "flex", gap: "7px", alignItems: "end" });
  const fieldStyle = {
    display: "flex", flexDirection: "column", gap: "3px", textAlign: "left",
    fontSize: "10px", color: "#d4d9e5", minWidth: "0", flex: "1"
  };
  const goalLabel = document.createElement("label");
  goalLabel.textContent = "Στόχος";
  Object.assign(goalLabel.style, fieldStyle);
  const goalInput = document.createElement("input");
  goalInput.type = "number";
  goalInput.min = "1";
  goalInput.max = String(MAX_GOAL);
  goalInput.step = "1";
  goalInput.value = String(state.goal);
  goalInput.title = "Στόχος επιβεβαιωμένων Like";
  Object.assign(goalInput.style, {
    width: "100%", boxSizing: "border-box", textAlign: "center", borderRadius: "6px",
    padding: "6px 3px", border: "1px solid #65718c", outline: "none", color: "#fff",
    background: "#282b37", font: "bold 14px Arial,sans-serif", userSelect: "text",
    height: "32px"
  });
  goalLabel.append(goalInput);

  const speedLabel = document.createElement("label");
  speedLabel.textContent = "Ταχύτητα";
  Object.assign(speedLabel.style, fieldStyle);
  const speedSelect = document.createElement("select");
  speedSelect.title = "×0 κανονική, ×1 γρήγορη, ×2 πολύ γρήγορη — αλλάζει μόνο την αναμονή μεταξύ αντιδράσεων";
  speedSelect.setAttribute("aria-label", "Ταχύτητα");
  Object.assign(speedSelect.style, {
    width: "100%", height: "32px", boxSizing: "border-box", background: "#282b37", color: "#fff",
    borderRadius: "6px", padding: "4px 5px", border: "1px solid #65718c",
    font: "bold 13px Arial", cursor: "pointer"
  });
  for (const [value, text] of [["x0", "×0 Κανονική"], ["x1", "×1 Γρήγορη"], ["x2", "×2 Πολύ γρήγορη"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    speedSelect.append(option);
  }
  speedSelect.value = state.speed;
  speedLabel.append(speedSelect);
  settingsRow.append(goalLabel, speedLabel);

  const reactionLabel = document.createElement("label");
  reactionLabel.textContent = "Αντίδραση Facebook";
  Object.assign(reactionLabel.style, fieldStyle, { flex: "none" });
  const reactionSelect = document.createElement("select");
  reactionSelect.setAttribute("aria-label", "Αντίδραση στο Facebook");
  Object.assign(reactionSelect.style, {
    width: "100%", boxSizing: "border-box", background: "#282b37", color: "#fff",
    borderRadius: "6px", padding: "5px", border: "1px solid #65718c",
    font: "bold 12px Arial", height: "30px"
  });
  for (const [value, text] of [
    ["like", "👍 Χεράκι (Like)"],
    ["love", "❤️ Καρδούλα (Love)"],
    ["mixed", "👍❤️ Μικτό (εναλλάξ)"]
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    reactionSelect.append(option);
  }
  reactionSelect.value = state.fbMode;
  reactionLabel.append(reactionSelect);

  function control(symbol, name, color) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = symbol;
    b.title = name;
    b.setAttribute("aria-label", name);
    Object.assign(b.style, {
      flex: "1", minWidth: "0", height: "33px", padding: "4px", background: color,
      color: "white", border: "1px solid rgba(255,255,255,.12)",
      borderRadius: "7px", cursor: "pointer", font: "bold 18px Arial,sans-serif"
    });
    return b;
  }
  const row = document.createElement("div");
  Object.assign(row.style, { display: "flex", gap: "7px" });
  const startButton = control("▶", "Start", "#17844d");
  const pauseButton = control("⏸", "Pause", "#85661c");
  const resetButton = control("↻", "Reset", "#a63c4b");
  row.append(startButton, pauseButton, resetButton);

  const summary = document.createElement("div");
  Object.assign(summary.style, {
    display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
    minHeight: "36px", gap: "3px", background: "#252a35",
    border: "1px solid #424c66", borderRadius: "8px", padding: "4px"
  });
  const counter = document.createElement("div");
  Object.assign(counter.style, { fontSize: "19px", lineHeight: "23px", fontWeight: "bold", fontVariantNumeric: "tabular-nums" });
  const facebookTotals = document.createElement("div");
  Object.assign(facebookTotals.style, { fontSize: "10px", color: "#c7d0e0" });
  summary.append(counter);
  if (platform === "facebook") summary.append(facebookTotals);
  const status = document.createElement("div");
  Object.assign(status.style, {
    fontSize: "10px", color: "#f0bf7c", lineHeight: "1.35", textAlign: "center",
    whiteSpace: "pre-line", wordBreak: "break-word", display: "none"
  });

  // Η προβολή (Feed ή Stories) ανιχνεύεται από το URL της πλατφόρμας.
  // Δεν υπάρχουν χειροκίνητα κουμπιά επιλογής περιεχομένου.
  const activeMode=document.createElement('div');
  activeMode.setAttribute('aria-live','polite');
  Object.assign(activeMode.style,{
    fontSize:'10px',textAlign:'center',fontWeight:'bold',color:'#b7e6ff',
    borderRadius:'5px',padding:'3px',background:'#202d40'
  });
  function detectedView() {
    if (platform==='instagram') return instagramStoryRoute() ? 'stories' : 'feed';
    if (platform==='facebook') return facebookStoryRoute() ? 'fb-stories' : 'feed';
    return 'feed';
  }
  function refreshView() {
    state.view=detectedView();
    if (platform!=='instagram' && platform!=='facebook') return;
    const stories=inStories();
    activeMode.textContent=stories
      ? 'ΑΥΤΟΜΑΤΑ: 📷 ΙΣΤΟΡΙΕΣ'
      : 'ΑΥΤΟΜΑΤΑ: 📰 ΡΟΗ / ΔΗΜΟΣΙΕΥΣΕΙΣ';
    activeMode.title=stories
      ? (platform==='facebook' ? 'Αναγνωρίστηκε Facebook Story — έως 5 Love ανά ιστορία.' : 'Αναγνωρίστηκε Instagram Story — ένα Like ανά ιστορία.')
      : 'Αναγνωρίστηκε η ροή — Like στις δημοσιεύσεις που εμφανίζονται.';
    goalInput.max=String(stories && platform==='facebook' ? MAX_FB_STORY_GOAL : MAX_GOAL);
    goalInput.value=String(stories ? (platform==='facebook'?state.fbStoryGoal:state.storyGoal) : state.goal);
    goalLabel.firstChild.textContent=stories?'Στόχος ιστοριών':'Στόχος Like';
    goalInput.title=stories?'Αριθμός ιστοριών, όχι αριθμός καρδιών':'Στόχος επιβεβαιωμένων Likes';
    reactionSelect.disabled=running || stories;
    reactionLabel.style.display=platform==='facebook' && stories?'none':'flex';
    if(platform==='facebook') {
      facebookTotals.style.display=stories?'none':'block';
    }
  }
  // ----------- FACEBOOK BIRTHDAYS -----------
  const birthdayToggle = document.createElement('button');
  birthdayToggle.type = 'button';
  birthdayToggle.textContent = '🎂 Ευχές γενεθλίων';
  birthdayToggle.title = 'Πάτησε μία από τις 10 ευχές για αυτόματη αντιγραφή — δημοσίευση μόνο χειροκίνητα';
  Object.assign(birthdayToggle.style, {
    background: '#29374c', color: '#eef5ff', border: '1px solid #4e6e96',
    borderRadius: '7px', font: 'bold 11px Arial', padding: '6px', cursor: 'pointer'
  });
  const birthdayArea = document.createElement('div');
  Object.assign(birthdayArea.style, {
    display: 'none', flexDirection: 'column', gap: '6px',
    padding: '7px', background: '#202b3c', border: '1px solid #435875', borderRadius: '8px'
  });
  const birthdayText = document.createElement('textarea');
  birthdayText.rows = 3;
  birthdayText.setAttribute('aria-label', 'Κείμενο ευχής');
  const birthdayInfo = document.createElement('div');
  Object.assign(birthdayInfo.style, { fontSize: '10px', color: '#b9d3f4', lineHeight: '1.35' });
  const bRow = document.createElement('div');
  Object.assign(bRow.style, { display: 'flex', gap: '5px' });
  const bAgain = document.createElement('button');
  const bCopy = document.createElement('button');
  const bFill = document.createElement('button');
  const bOpen = document.createElement('button');
  for (const [b, text] of [[bAgain,'↻ Άλλη'], [bCopy,'📋 Αντιγραφή'], [bFill,'✍ Συμπλήρωση']]) {
    b.type = 'button';
    b.textContent = text;
    Object.assign(b.style, {
      flex: '1', minWidth: '0', font: 'bold 10px Arial', background: '#364969',
      color: 'white', border: '1px solid #6580a3', borderRadius: '6px',
      padding: '6px 2px', cursor: 'pointer'
    });
    bRow.append(b);
  }
  for (const field of [birthdayText]) {
    Object.assign(field.style, { width: '100%', boxSizing: 'border-box',
      background: '#161e2c', border: '1px solid #637594', borderRadius: '6px',
      color: '#fff', padding: '6px', font: '12px Arial', resize: 'vertical' });
  }
  bOpen.type = 'button';
  bOpen.textContent = 'Άνοιγμα γενεθλίων Facebook';
  Object.assign(bOpen.style, {
    background: '#233d63', border: '1px solid #516c96', borderRadius: '6px',
    color: 'white', font: 'bold 11px Arial', padding: '7px', cursor: 'pointer'
  });
  const birthdayList = document.createElement('div');
  birthdayList.setAttribute('aria-label', '10 ευχές γενεθλίων — πάτησε για αντιγραφή');
  Object.assign(birthdayList.style, {
    display:'flex', flexDirection:'column', gap:'4px',
    maxHeight:'190px', overflowY:'auto', padding:'2px',
    overscrollBehavior:'contain'
  });
  const birthdaySamples = [
    'Χρόνια πολλά. Να τα εκατοστίσεις κι ό,τι επιθυμείς να το έχεις με αγάπη, υγεία και ευτυχία.',
    'Χρόνια πολλά! Να είσαι πάντα καλά, με υγεία, αγάπη και ευτυχία.',
    'Χρόνια πολλά! Ό,τι επιθυμείς να γίνει πραγματικότητα και να έχεις πάντα υγεία και χαρά.',
    'Χρόνια πολλά! Να τα εκατοστίσεις και να έχεις πάντα υγεία, αγάπη και ευτυχία.',
    'Χρόνια πολλά! Να έχεις πάντα υγεία, αγάπη και να πραγματοποιήσεις ό,τι επιθυμείς.',
    'Χρόνια πολλά! Σου εύχομαι υγεία, αγάπη και ό,τι καλύτερο επιθυμείς.',
    'Χρόνια πολλά! Να χαίρεσαι την κάθε σου μέρα με υγεία και ευτυχία.',
    'Χρόνια πολλά! Να είσαι πάντα καλά και να έχεις όλα όσα επιθυμείς.',
    'Χρόνια πολλά! Να τα εκατοστίσεις με υγεία, αγάπη και πολλή ευτυχία.',
    'Χρόνια πολλά! Κάθε σου επιθυμία να πραγματοποιηθεί και να έχεις πάντα υγεία.'
  ];
  let birthdayIndex = Math.floor(Math.random() * birthdaySamples.length);
  let birthdayEditor = null;
  const birthdayWishButtons = [];
  function refreshBirthday() {
    const selectedIndex = birthdayIndex % birthdaySamples.length;
    birthdayText.value = birthdaySamples[selectedIndex];
    birthdayWishButtons.forEach((button, index) => {
      const selected = index === selectedIndex;
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      button.style.borderColor = selected ? '#8bb8ee' : '#526b8b';
      button.style.background = selected ? '#2b4568' : '#29374c';
    });
  }
  async function copyBirthdayWish(index) {
    birthdayIndex = index;
    refreshBirthday();
    try {
      await navigator.clipboard.writeText(birthdaySamples[index]);
      birthdayInfo.textContent = `✓ Αντιγράφηκε η ευχή ${index + 1}. Επικόλλησέ την όπου θέλεις.`;
    } catch (_) {
      birthdayText.focus();
      birthdayText.select();
      birthdayInfo.textContent = 'Δεν έγινε αυτόματη αντιγραφή. Η ευχή επιλέχθηκε — πάτησε Ctrl+C.';
    }
  }
  birthdaySamples.forEach((wish, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = wish;
    button.setAttribute('aria-pressed', 'false');
    button.title = 'Πάτησε για αυτόματη αντιγραφή';
    Object.assign(button.style, {
      width:'100%', flex:'0 0 auto', boxSizing:'border-box',
      textAlign:'left', whiteSpace:'normal', lineHeight:'1.3',
      font:'11px Arial', color:'#eef5ff',
      background:'#29374c', border:'1px solid #526b8b',
      borderRadius:'6px', padding:'6px 7px', cursor:'pointer'
    });
    button.addEventListener('click', () => { void copyBirthdayWish(index); });
    birthdayWishButtons.push(button);
    birthdayList.append(button);
  });
  birthdayArea.append(birthdayList, birthdayText, bRow, birthdayInfo, bOpen);
  refreshBirthday();
  bAgain.addEventListener('click', () => { birthdayIndex++; refreshBirthday(); });
  birthdayToggle.addEventListener('click', () => {
    const show = birthdayArea.style.display === 'none';
    birthdayArea.style.display = show ? 'flex' : 'none';
    birthdayInfo.textContent = 'Πάτησε μία από τις 10 ευχές για αυτόματη αντιγραφή ή χρησιμοποίησε «Συμπλήρωση». Η δημοσίευση γίνεται μόνο από εσένα.';
    if (show && !/\/events\/birthdays\/?/.test(location.pathname)) {
      birthdayInfo.textContent = 'Άνοιξε πρώτα τη σελίδα Γενέθλια για να επιλέξεις παραλήπτη.';
    }
    requestAnimationFrame(() => {
      const r = shell.getBoundingClientRect();
      if (shell.style.left) position(r.left, r.top);
    });
  });
  bOpen.addEventListener('click', () => {
    window.open('https://www.facebook.com/events/birthdays/', '_blank', 'noopener');
  });
  bCopy.addEventListener('click', async () => {
    birthdayText.select();
    try {
      await navigator.clipboard.writeText(birthdayText.value);
      birthdayInfo.textContent = '✓ Αντιγράφηκε. Επικόλλησε στο πεδίο της επιλεγμένης ευχής.';
    } catch (_) {
      birthdayInfo.textContent = 'Επίλεξε το κείμενο και πάτησε Ctrl+C.';
    }
  });
  function isBirthdayEditor(el) {
    if (!el || !el.isConnected || shell.contains(el) ||
        !/\/events\/birthdays\/?/.test(location.pathname)) return false;
    if (!(el.matches('textarea, input[type="text"], [contenteditable="true"], [role="textbox"]'))) return false;
    if (el.closest('header, nav, [role="navigation"], [role="banner"], [role="search"], [aria-label*="Messenger"]')) return false;
    const hint = [el.getAttribute('aria-label'), el.getAttribute('placeholder'),
      el.getAttribute('data-placeholder'), el.getAttribute('title')].filter(Boolean).join(' ').toLowerCase();
    if (/(search|αναζήτ|comment|σχόλ|messenger|chat|συνομιλ)/.test(hint)) return false;
    if (el.matches('input[type="text"]') &&
        !/(birthday|γενέθ|timeline|χρονο|ευχ|wish|writ|τοίχο|γράψ)/.test(hint)) return false;
    return true;
  }
  const onBirthdayFocus = event => {
    if (platform !== 'facebook') return;
    const target = event.target;
    if (target instanceof Element && isBirthdayEditor(target)) birthdayEditor = target;
  };
  if (platform === 'facebook') document.addEventListener('focusin', onBirthdayFocus, true);
  bFill.addEventListener('click', () => {
    if (!isBirthdayEditor(birthdayEditor)) {
      birthdayInfo.textContent = '⚠️ Πάτησε πρώτα το πεδίο ευχής του φίλου στη σελίδα Γενέθλια.';
      return;
    }
    if (!birthdayText.value.trim()) {
      birthdayInfo.textContent = '⚠️ Γράψε πρώτα μια ευχή.';
      return;
    }
    const el = birthdayEditor;
    el.focus();
    let ok = false;
    try {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const setter = Object.getOwnPropertyDescriptor(
          el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
          'value')?.set;
        setter?.call(el, birthdayText.value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        ok = el.value === birthdayText.value;
      } else if (el.isContentEditable) {
        document.getSelection()?.selectAllChildren(el);
        document.execCommand('insertText', false, birthdayText.value);
        ok = (el.innerText || el.textContent || '').includes(birthdayText.value);
      }
    } catch (_) { ok = false; }
    birthdayInfo.textContent = ok
      ? '✓ Η ευχή συμπληρώθηκε. Έλεγξε το όνομα και πάτησε εσύ Δημοσίευση.'
      : 'Δεν ολοκληρώθηκε η συμπλήρωση. Χρησιμοποίησε Αντιγραφή.';
  });

  header.classList.add('slp-header');
  expanded.classList.add('slp-expanded');
  bubble.classList.add('slp-bubble');
  row.classList.add('slp-actions');
  summary.classList.add('slp-summary');
  facebookTotals.classList.add('slp-totals');
  status.classList.add('slp-status');
  activeMode.classList.add('slp-active-mode');
  birthdayArea.classList.add('slp-birthday-area');
  birthdayInfo.classList.add('slp-birthday-info');
  expanded.append(header, themeSettings);
  if (platform === "instagram" || platform === "facebook") expanded.append(activeMode);
  expanded.append(settingsRow);
  if (platform === "facebook") expanded.append(reactionLabel);
  expanded.append(row, summary, status);
  if (platform === 'facebook') expanded.append(birthdayToggle, birthdayArea);
  shell.append(bubble, expanded);
  document.body.append(shell);

  function update(message) {
    if (message !== undefined) statusMessage = message;
    const reactionSymbol = platform === "facebook"
      ? (state.fbMode === "like" ? "👍" : state.fbMode === "love" ? "❤️" : "👍❤️")
      : "❤️";
    counter.textContent = inStories()
      ? (platform==='facebook' ? `❤️  ${fbStoryCount} / ${state.fbStoryGoal}` : `❤️  ${storyCount} / ${state.storyGoal}`)
      : `${reactionSymbol}  ${count} / ${state.goal}`;
    if (platform === "facebook") {
      bubbleIcon.textContent = inStories() ? "📷" : (state.fbMode === "like" ? "👍" : state.fbMode === "love" ? "♥" : "👍♥");
      facebookTotals.textContent = `👍 ${fbLikeCount}  ·  ❤️ ${fbLoveCount}`;
    }
    bubbleCount.textContent = inStories()
      ? (platform==='facebook' ? `${fbStoryCount}/${state.fbStoryGoal}` : `${storyCount}/${state.storyGoal}`)
      : `${count}/${state.goal}`;
    bubble.title = `${PLATFORM.label}: ${bubbleCount.textContent} — ${statusMessage}. Κλικ: Max, σύρε: μετακίνηση`;
    const important = platform==='facebook' && inStories()
      ? /⚠|⏸|✅|Δεν |Σφάλμα|Άνοιξε πρώτα|Ο στόχος καλύφθηκε/iu.test(statusMessage)
      : /⚠|⏸|✅|Δεν |Σφάλμα|ελέγχ|αναζήτηση|αναγνώριση|Αντιγράφηκαν|Επικόλλησε|❤️❤️❤️/iu.test(statusMessage);
    status.style.display = important ? "block" : "none";
    status.textContent = important ? statusMessage : "";
    startButton.disabled = running;
    pauseButton.disabled = !running;
    goalInput.disabled = running;
    reactionSelect.disabled = running || inStories();
    speedSelect.disabled = running;
    startButton.style.opacity = running ? ".45" : "1";
    pauseButton.style.opacity = running ? "1" : ".45";
    bubble.style.border = running ? "2px solid #35d178" : "2px solid #696979";
  }

  function stop(message = "⏸ Σε παύση") {
    running = false;
    token++;
    update(message);
    if (platform === "facebook") {
      void fbDebugInput('releaseNow').catch(() => {});
    }
  }

  let placementTouched = false;
  let placementRevision = 0;
  let placementLoaded = false;
  function position(x, y) {
    const left = Math.max(0, Math.min(x, Math.max(0, innerWidth - shell.offsetWidth)));
    const top = Math.max(0, Math.min(y, Math.max(0, innerHeight - shell.offsetHeight)));
    Object.assign(shell.style, {
      left: `${left}px`, top: `${top}px`, right: "auto", bottom: "auto"
    });
    state.x = left;
    state.y = top;
  }
  function persistPlacement() {
    placementTouched = true;
    const item = {
      x: state.x, y: state.y, mini: state.mini,
      updatedAt: Date.now(), revision: ++placementRevision
    };
    try { localStorage.setItem(POSITION_KEY, JSON.stringify(item)); } catch (_) {}
    if (chrome?.storage?.local) {
      void chrome.storage.local.set({ [POSITION_KEY]: item }).catch(error =>
        console.warn('Social Like Panel: αδυναμία αποθήκευσης θέσης', error));
    }
  }
  function mode(mini, initial = false) {
    const oldRect = shell.getBoundingClientRect();
    state.mini = mini;
    bubble.style.display = mini ? "flex" : "none";
    expanded.style.display = mini ? "none" : "flex";
    shell.style.borderRadius = mini ? "50%" : "12px";
    if (initial && Number.isFinite(state.x) && Number.isFinite(state.y)) {
      position(state.x, state.y);
    } else if (!initial || shell.style.left) {
      position(oldRect.left, oldRect.top);
    }
    if (!initial) persistPlacement();
  }
  try {
    const localSaved = JSON.parse(localStorage.getItem(POSITION_KEY) || 'null');
    if (localSaved && typeof localSaved.mini === 'boolean' &&
        Number.isFinite(localSaved.x) && Number.isFinite(localSaved.y)) {
      state.mini = localSaved.mini;
      state.x = localSaved.x;
      state.y = localSaved.y;
    }
  } catch (_) {}
  mode(state.mini, true);
  if (chrome?.storage?.local) {
    void chrome.storage.local.get(POSITION_KEY).then(result => {
      placementLoaded = true;
      if (placementTouched || !shell.isConnected) return;
      const saved = result?.[POSITION_KEY];
      if (!saved || typeof saved.mini !== 'boolean' ||
          !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return;
      state.x = saved.x;
      state.y = saved.y;
      mode(saved.mini, true);
      try { localStorage.setItem(POSITION_KEY, JSON.stringify(saved)); } catch (_) {}
    }).catch(() => { placementLoaded = true; });
  }
  miniButton.addEventListener("click", () => {showAppearance(false);mode(true);});
  closePanelButton.addEventListener('click', () => {
    // Existing destroy() stops timers/automation and releases the Facebook
    // debugger; it also removes the panel without changing saved placement.
    window.__socialLikePanel?.destroy?.();
  });
  const onResize = () => {
    const r = shell.getBoundingClientRect();
    if (shell.style.left) position(r.left, r.top);
  };
  window.addEventListener("resize", onResize);

  let drag = null;
  let blockBubbleClick = false;
  function beginDrag(event, handle) {
    if (appearance.locked) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.target.closest("button") && handle !== bubble) return;
    const r = shell.getBoundingClientRect();
    placementTouched = true;
    drag = { px: event.clientX, py: event.clientY, x: r.left, y: r.top, moved: false };
    handle.setPointerCapture(event.pointerId);
    handle.style.cursor = "grabbing";
    event.preventDefault();
  }
  function dragMove(event) {
    if (!drag) return;
    const dx = event.clientX - drag.px;
    const dy = event.clientY - drag.py;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (drag.moved) position(drag.x + dx, drag.y + dy);
  }
  function endDrag(event, handle) {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    handle.style.cursor = "grab";
    if (moved) {
      persistPlacement();
      if (handle === bubble) blockBubbleClick = true;
    }
  }
  for (const el of [bubble, header]) {
    el.addEventListener("pointerdown", e => beginDrag(e, el));
    el.addEventListener("pointermove", dragMove);
    el.addEventListener("pointerup", e => endDrag(e, el));
    el.addEventListener("pointercancel", e => endDrag(e, el));
  }
  bubble.addEventListener("click", () => {
    if (blockBubbleClick) { blockBubbleClick = false; return; }
    mode(false);
  });

  function scrollAndSeek() {
    const oldY = window.scrollY;
    scrollFeed();
    return window.scrollY !== oldY;
  }

  async function verify(target, ownToken, desired = "like") {
    const attempts = platform === "facebook" ? 16 : 12;
    for (let i = 0; i < attempts; i++) {
      await sleep(250);
      if (!running || ownToken !== token) return false;
      if (confirmed(target, desired)) return true;
    }
    return false;
  }

  async function run(ownToken) {
    if (platform === 'instagram' && state.view === 'stories') return runInstagramStories(ownToken);
    if (platform === 'facebook' && state.view === 'fb-stories') return runFacebookStories(ownToken);
    if (platform === "tiktok") return runTikTok(ownToken);
    while (running && ownToken === token && count < state.goal) {
      const target = nextTarget();
      if (!target) {
        empties++;
        if (empties >= PLATFORM.emptyLimit) {
          stop("⏸ Δεν βρέθηκαν νέα posts.\nΠάτησε Start για συνέχεια.");
          return;
        }
        update(`Αναζήτηση posts (${empties}/${PLATFORM.emptyLimit})`);
        scrollAndSeek();
        await sleep(PLATFORM.scrollWait);
        continue;
      }
      empties = 0;
      const desired = platform !== "facebook" ? "like" :
        (state.fbMode === "mixed" ? (count % 2 === 0 ? "like" : "love") : state.fbMode);
      try {
        if (platform === "facebook" && !facebookFresh(label(target.button))) continue;
        if (platform === "facebook" && desired === "love") {
          update("❤️ Επιλογή Love από το μενού...");
          const clicked = await selectFacebookLove(target, ownToken);
          if (!running || ownToken !== token) return;
          if (!clicked) {
            markAttempted(target);
            loveMisses++;
            if (loveMisses >= 3) {
              stop("⏸ Το Facebook δεν εμφάνισε ασφαλή καρδούλα σε 3 αναρτήσεις.\nΈλεγξε τη σελίδα και πάτησε Start.");
              return;
            }
            update(`⚠️ Παράλειψη ανάρτησης χωρίς ασφαλές ❤️ (${loveMisses}/3)`);
            scrollFeed();
            await sleep(PLATFORM.scrollWait);
            continue;
          }
        } else {
          target.button.click();
        }
        markAttempted(target);
        const ok = await verify(target, ownToken, desired);
        if (!running || ownToken !== token) return;
        if (!ok) {
          stop(`⚠️ Δεν επιβεβαιώθηκε το ${desired === "love" ? "❤️ Love" : "👍 Like"}.\nΈλεγξε τη σελίδα, μετά Start.`);
          return;
        }
        count++;
        if (desired === "love") loveMisses = 0;
        if (platform === "facebook") {
          if (desired === "love") fbLoveCount++;
          else fbLikeCount++;
        }
        update(count >= state.goal ? "✅ Ολοκληρώθηκε" : `✓ Επιβεβαιωμένο ${desired === "love" ? "Love" : "Like"}`);
        if (count >= state.goal) {
          stop("✅ Ολοκληρώθηκε");
          return;
        }
        await sleep(randomDelay());
      } catch (error) {
        console.error("Social Like Panel:", error);
        stop("⚠️ Σφάλμα — έλεγξε το Console.");
        return;
      }
    }
  }

  startButton.addEventListener("click", () => {
    if (running) return;
    const n = Number(goalInput.value);
    if (!Number.isSafeInteger(n) || n < 1 || n > MAX_GOAL) {
      update("⚠️ Βάλε ακέραιο στόχο από 1 έως 10000.");
      goalInput.focus();
      return;
    }
    if (platform === 'instagram' && state.view==='stories') {
      if (!instagramStoryRoute()) {update('📷 Άνοιξε πρώτα μία ιστορία στο Instagram.');return;}
      state.storyGoal=n;
    } else if (platform==='facebook' && state.view==='fb-stories') {
      if (!facebookStoryRoute()) {update('📷 Άνοιξε πρώτα μια ιστορία Facebook.');return;}
      if (n>MAX_FB_STORY_GOAL) {update('⚠️ Έως '+MAX_FB_STORY_GOAL+' ιστορίες ανά εκτέλεση.');return;}
      state.fbStoryGoal=n;
    } else state.goal=n;
    if (platform === "facebook") state.fbMode = reactionSelect.value;
    state.speed = speedSelect.value;
    saveState();
    if ((inStories() ? (platform==='facebook'?fbStoryCount:storyCount):count)>=n) {
      update("Ο στόχος καλύφθηκε: αύξησέ τον ή πάτησε Reset.");
      return;
    }
    empties = 0;
    loveMisses = 0;
    running = true;
    const ownToken = ++token;
    update("▶ Εκτελείται...");
    void run(ownToken);
  });
  pauseButton.addEventListener("click", () => {
    if (running) stop("⏸ Σε παύση — Start για συνέχεια.");
  });
  resetButton.addEventListener("click", () => {
    stop("Έτοιμο");
    if (platform === 'instagram' && state.view==='stories') {
      storyCount=0; storyProcessed=new Set(); update('Μηδενίστηκε'); return;
    }
    if (platform==='facebook' && state.view==='fb-stories') {
      fbStoryCount=0; fbStoryProcessed=new Set();
      update('Μηδενίστηκε');return;
    }
    count = 0;
    fbLikeCount = 0;
    fbLoveCount = 0;
    empties = 0;
    loveMisses = 0;
    attemptedButtons = new WeakSet();
    attemptedArticles = new WeakSet();
    attemptedPermalinks = new Set();
    ttProcessedKeys = new Set();
    update("Μηδενίστηκε");
  });
  reactionSelect.addEventListener("change", () => {
    if (running || platform !== "facebook") return;
    state.fbMode = reactionSelect.value;
    saveState();
    update("Έτοιμο — επίλεξε αντίδραση και Start");
  });
  speedSelect.addEventListener("change", () => {
    if (running) return;
    state.speed = speedSelect.value;
    saveState();
    update("Έτοιμο — ταχύτητα " + state.speed.toUpperCase().replace("X", "×"));
  });
  goalInput.addEventListener("change", () => {
    if (running) return;
    const n = Number(goalInput.value);
    const limit = platform==='facebook' && state.view==='fb-stories' ? MAX_FB_STORY_GOAL : MAX_GOAL;
    if (Number.isSafeInteger(n) && n >= 1 && n <= limit) {
      if (platform==='instagram' && state.view==='stories') state.storyGoal=n;
      else if (platform==='facebook' && state.view==='fb-stories' && n<=MAX_FB_STORY_GOAL) state.fbStoryGoal=n;
      else if (!inStories()) state.goal=n;
      saveState();
      update("Έτοιμο");
    } else {
      goalInput.value=String(inStories() ? (platform==='facebook' ? state.fbStoryGoal : state.storyGoal) : state.goal);
      update("⚠️ Επιτρεπτός στόχος: 1–"+limit+".");
    }
  });

  function onStoryPageHide() {
    if (platform==='facebook' && running && state.view==='fb-stories') stop();
  }
  if (platform==='facebook') window.addEventListener('pagehide', onStoryPageHide);
  window.__socialLikePanel = {
    destroy() {
      stop();
      if (routeSyncTimer !== null) window.clearInterval(routeSyncTimer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pagehide", onStoryPageHide);
      if (platform === 'facebook') document.removeEventListener('focusin', onBirthdayFocus, true);
      systemTheme.removeEventListener('change', onSystemTheme);
      if (chrome?.storage?.onChanged) chrome.storage.onChanged.removeListener(onThemeStorage);
      shell.remove();
      delete window.__socialLikePanel;
    }
  };
  if (platform === 'instagram' || platform === 'facebook') refreshView();
  update("Έτοιμο");

  // Facebook/Instagram navigate internally without a full page load. Poll only
  // the route (not the feed DOM) so Feed <-> Stories switches are detected.
  let lastDetectedView = state.view;
  const routeSyncTimer = (platform === 'instagram' || platform === 'facebook')
    ? window.setInterval(() => {
        const nextView = detectedView();
        if (nextView === lastDetectedView) return;
        const wasRunning = running;
        if (wasRunning) stop('↪ Αλλαγή προβολής — προσαρμογή λειτουργίας...');
        lastDetectedView = nextView;
        state.view = nextView;
        refreshView();
        update(nextView === 'feed' ? '📰 Αναγνωρίστηκε η ροή.' : '📷 Αναγνωρίστηκαν οι Ιστορίες.');
        if (wasRunning) {
          const target = nextView === 'stories'
            ? (platform === 'facebook' ? state.fbStoryGoal : state.storyGoal)
            : state.goal;
          const current = nextView === 'stories'
            ? (platform === 'facebook' ? fbStoryCount : storyCount)
            : count;
          if (current < target) {
            update('▶ Αυτόματη προσαρμογή στη νέα προβολή...');
            // Give the previous Facebook debugger session time to release.
            window.setTimeout(() => {
              if (detectedView() !== nextView || running) return;
              running = true;
              const ownToken = ++token;
              void run(ownToken);
            }, platform === 'facebook' ? 350 : 80);
          } else {
            update('Ο στόχος της νέας προβολής έχει ήδη καλυφθεί.');
          }
        }
      }, 450)
    : null;
})();