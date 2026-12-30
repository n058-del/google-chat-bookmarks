(function () {
  const isTop = window === window.top;
  const host = location.hostname;
  const PARENT_ORIGIN = "https://mail.google.com";

  // ====== בחלון הראשי של Gmail: רק עונים לבקשות מהצ'אט (כתובת נוכחית / מעבר לשיחה) ======
  if (isTop && host === "mail.google.com") {
    window.addEventListener("message", (e) => {
      if (e.origin !== "https://chat.google.com") return;
      const d = e.data;
      if (!d || d.cb !== "cb-req") return;
      if (d.type === "get-url") {
        e.source.postMessage({ cb: "cb-res", type: "url", href: location.href }, e.origin);
      } else if (
        d.type === "navigate" &&
        typeof d.url === "string" &&
        d.url.startsWith(location.origin + "/")
      ) {
        location.href = d.url;
      }
    });
    return;
  }

  if (host !== "chat.google.com") return;
  if (document.getElementById("cb-toggle")) return;

  // ====== הגדרות ======
  const MESSAGE_ATTRS = ["data-message-id", "data-topic-id", "data-id"];
  const STORE_KEY = "cb_bookmarks_v2";
  const PENDING_KEY = "cb_pending";

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // אחרי רענון/עדכון של התוסף, העותק הישן בדף כבר לא יכול לפעול, ולכן עוצרים אותו
  function alive() {
    try {
      return !!chrome.runtime.id;
    } catch (err) {
      return false;
    }
  }

  // ====== הכתובת של השיחה הנוכחית ======
  // בתוך Gmail הצ'אט נמצא ב-iframe, אז שואלים את החלון הראשי מה הכתובת שלו
  let topHref = isTop ? location.href : null;

  if (!isTop) {
    window.addEventListener("message", (e) => {
      if (e.origin !== PARENT_ORIGIN || e.source !== window.parent) return;
      const d = e.data;
      if (d && d.cb === "cb-res" && d.type === "url" && typeof d.href === "string") {
        topHref = d.href;
      }
    });
    const ask = () => {
      try {
        window.parent.postMessage({ cb: "cb-req", type: "get-url" }, PARENT_ORIGIN);
      } catch (err) {}
    };
    ask();
    const askTimer = setInterval(() => {
      if (!alive()) {
        clearInterval(askTimer);
        return;
      }
      ask();
    }, 800);
  }

  function currentHref() {
    return isTop ? location.href : topHref;
  }

  function keyFromHref(href) {
    let u;
    try {
      u = new URL(href);
    } catch (err) {
      return null;
    }
    const h = u.hash.match(/chat\/(space|dm)\/([^/?]+)/);
    if (h) return h[1] + "/" + h[2];
    const p = u.pathname.match(/\/(room|dm|space)\/([^/?#]+)/);
    if (p) return p[1] + "/" + p[2];
    const a = u.pathname.match(/\/app\/chat\/([^/?#]+)/);
    if (a) return "chat/" + a[1];
    if (u.hostname === "chat.google.com") {
      const path = u.pathname.replace(/^\/u\/\d+/, "");
      if (path.length > 1) return "path:" + path + u.hash;
    }
    return null;
  }

  function getSpaceKey() {
    const href = currentHref();
    return href ? keyFromHref(href) : null;
  }

  function getSpaceName() {
    // שם השיחה הוא הטקסט הכי גדול בכותרת העליונה (מפרידי תאריך וכד' קטנים ממנו)
    let best = "";
    let bestSize = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("#cb-panel, #cb-star, #cb-toggle")) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.top < 0 || r.top > 110) continue;
      let own = "";
      for (const n of el.childNodes) if (n.nodeType === 3) own += n.textContent;
      own = own.trim().replace(/\s+/g, " ");
      if (own.length < 2 || own.length > 80) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize) || 0;
      if (fs > bestSize) {
        bestSize = fs;
        best = own;
      }
    }
    if (bestSize >= 16) return best;
    return document.title.replace(/\s*[-–|]\s*(Google )?Chat.*$/i, "").trim();
  }

  function navigateTo(url) {
    if (isTop) location.href = url;
    else window.parent.postMessage({ cb: "cb-req", type: "navigate", url }, PARENT_ORIGIN);
  }

  // ====== זיהוי הודעות ======
  function isMessageLike(el) {
    const r = el.getBoundingClientRect();
    return r.width > 120 && r.height > 10 && r.height < 900;
  }

  function findMessageEl(target) {
    let el = target;
    for (let i = 0; i < 25 && el && el !== document.body; i++, el = el.parentElement) {
      if (!el.getAttribute) continue;
      for (const attr of MESSAGE_ATTRS) {
        const v = el.getAttribute(attr);
        if (v && v.length > 5 && isMessageLike(el)) return el;
      }
    }
    return null;
  }

  function anyMessageEl() {
    for (const attr of MESSAGE_ATTRS) {
      for (const el of document.querySelectorAll("[" + attr + "]")) {
        const v = el.getAttribute(attr);
        if (v && v.length > 5 && isMessageLike(el)) return el;
      }
    }
    return null;
  }

  function getMsgId(el) {
    for (const attr of MESSAGE_ATTRS) {
      const v = el.getAttribute(attr);
      if (v && v.length > 5) return attr + "=" + v;
    }
    return null;
  }

  function findMsgById(id) {
    const i = id.indexOf("=");
    const attr = id.slice(0, i);
    const val = id.slice(i + 1);
    for (const el of document.querySelectorAll("[" + attr + "]")) {
      if (el.getAttribute(attr) === val) return el;
    }
    return null;
  }

  function getScroller(el) {
    let p = el.parentElement;
    while (p) {
      const s = getComputedStyle(p);
      if (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight) return p;
      p = p.parentElement;
    }
    return document.scrollingElement;
  }

  // ====== אחסון (כל הסימניות של כל השיחות במקום אחד) ======
  async function loadAll() {
    const d = await chrome.storage.local.get(STORE_KEY);
    return d[STORE_KEY] || [];
  }

  async function saveAll(list) {
    await chrome.storage.local.set({ [STORE_KEY]: list });
  }

  const same = (x, b) => x.id === b.id && (x.spaceKey || null) === (b.spaceKey || null);

  // מעבר מהמבנה הישן (רשימה נפרדת לכל שיחה) למבנה החדש
  async function migrate() {
    const all = await chrome.storage.local.get(null);
    const legacyKeys = Object.keys(all).filter(
      (k) => k !== STORE_KEY && k !== PENDING_KEY && Array.isArray(all[k])
    );
    if (!legacyKeys.length) return;
    const list = all[STORE_KEY] || [];
    for (const k of legacyKeys) {
      for (const b of all[k]) {
        list.push({
          id: b.id,
          text: b.text || "",
          note: b.note || "",
          created: b.created || Date.now(),
          spaceKey: k.startsWith("path:") ? null : k,
          spaceUrl: null,
          spaceName: "",
        });
      }
    }
    await chrome.storage.local.set({ [STORE_KEY]: list });
    await chrome.storage.local.remove(legacyKeys);
  }

  // סימניות ישנות ללא כתובת: משלימים אותן ברגע שהשיחה שלהן פתוחה
  async function repairLegacy() {
    const cur = getSpaceKey();
    if (!cur) return;
    const list = await loadAll();
    let changed = false;
    for (const b of list) {
      if (b.spaceKey === cur) {
        if (!b.spaceUrl) {
          b.spaceUrl = currentHref();
          changed = true;
        }
        if (!b.spaceName) {
          const n = getSpaceName();
          if (n) {
            b.spaceName = n;
            changed = true;
          }
        }
      }
    }
    if (changed) await saveAll(list);
  }

  // ====== כפתור כוכב על הודעה ======
  const star = document.createElement("button");
  star.id = "cb-star";
  star.textContent = "⭐";
  star.title = "הוסיפי סימנייה";
  document.body.appendChild(star);

  let hoveredMsg = null;
  let hideTimer = null;

  function positionStar(msg) {
    const r = msg.getBoundingClientRect();
    if (r.bottom < 40 || r.top > window.innerHeight) {
      star.style.display = "none";
      return;
    }
    // הכוכב בתוך שורת ההודעה (ולא מחוצה לה), כדי שהעכבר לא "יצא" מההודעה בדרך אליו
    star.style.top = Math.max(r.top + 4, 4) + "px";
    star.style.left = Math.max(r.left + 6, 4) + "px";
    star.style.display = "block";
  }

  // כשהעכבר קרוב לכוכב לא מזיזים אותו, גם אם בדרך הוא עבר מעל אלמנט אחר
  function nearStar(e) {
    if (star.style.display === "none") return false;
    const r = star.getBoundingClientRect();
    const pad = 45;
    return (
      e.clientX >= r.left - pad &&
      e.clientX <= r.right + pad &&
      e.clientY >= r.top - pad &&
      e.clientY <= r.bottom + pad
    );
  }

  document.addEventListener("mouseover", (e) => {
    if (e.target.closest && e.target.closest("#cb-star, #cb-panel")) {
      clearTimeout(hideTimer);
      return;
    }
    if (nearStar(e)) {
      clearTimeout(hideTimer);
      return;
    }
    const msg = findMessageEl(e.target);
    clearTimeout(hideTimer);
    if (msg) {
      if (msg !== hoveredMsg || star.style.display === "none") {
        hoveredMsg = msg;
        positionStar(msg);
      }
    } else {
      hideTimer = setTimeout(() => (star.style.display = "none"), 700);
    }
  });

  // בגלילה הכוכב נשאר צמוד להודעה
  document.addEventListener(
    "scroll",
    () => {
      if (hoveredMsg && hoveredMsg.isConnected && star.style.display !== "none") positionStar(hoveredMsg);
    },
    true
  );

  star.addEventListener("click", async () => {
    if (!hoveredMsg) return;
    const key = getSpaceKey();
    if (!key) {
      toast("לא זיהיתי את השיחה. נסי לפתוח אותה מחדש");
      return;
    }
    const id = getMsgId(hoveredMsg);
    const list = await loadAll();
    if (list.some((b) => b.id === id && (b.spaceKey === key || !b.spaceKey))) {
      toast("ההודעה הזו כבר מסומנת");
      return;
    }
    const text = (hoveredMsg.innerText || "").trim().replace(/\s+/g, " ");
    list.push({
      id,
      spaceKey: key,
      spaceUrl: currentHref(),
      spaceName: getSpaceName(),
      text: text.slice(0, 140),
      note: "",
      created: Date.now(),
    });
    await saveAll(list);
    toast("הסימנייה נוספה ⭐");
  });

  // ====== קפיצה להודעה בתוך השיחה הנוכחית ======
  async function jumpTo(id, bm) {
    let lastTop = null;
    for (let i = 0; i < 60; i++) {
      const el = findMsgById(id);
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.add("cb-highlight");
        setTimeout(() => el.classList.remove("cb-highlight"), 2500);
        if (bm && !bm.spaceKey) await adopt(bm);
        return;
      }
      // ההודעה עוד לא נטענה: גוללים למעלה כדי שגוגל יטען הודעות ישנות
      const any = anyMessageEl();
      if (!any) {
        await sleep(500);
        if (i > 10) break;
        continue;
      }
      const sc = getScroller(any);
      if (i === 0) toast("מחפשת את ההודעה...");
      if (sc.scrollTop === 0 && lastTop === 0 && i > 3) break; // הגענו לתחילת השיחה
      lastTop = sc.scrollTop;
      sc.scrollTop = 0;
      await sleep(700);
    }
    toast("לא הצלחתי למצוא את ההודעה (אולי נמחקה?)");
  }

  // סימנייה ישנה שנמצאה בשיחה הנוכחית: משייכים אותה אליה
  async function adopt(bm) {
    const key = getSpaceKey();
    if (!key) return;
    const list = await loadAll();
    const t = list.find((x) => same(x, bm));
    if (t) {
      t.spaceKey = key;
      t.spaceUrl = currentHref();
      t.spaceName = getSpaceName();
      await saveAll(list);
    }
  }

  // ====== מעבר לשיחה אחרת והמשך לקפיצה ======
  async function openBookmark(b) {
    const cur = getSpaceKey();
    if (!b.spaceKey || b.spaceKey === cur) {
      await jumpTo(b.id, b);
      return;
    }
    if (!b.spaceUrl) {
      toast("כדי לעבור לשיחה הזו, פתחי אותה פעם אחת ואז נסי שוב");
      return;
    }
    await chrome.storage.local.set({
      [PENDING_KEY]: { id: b.id, spaceKey: b.spaceKey, ts: Date.now() },
    });
    toast("עוברת לשיחה " + (b.spaceName || "") + "...");
    navigateTo(b.spaceUrl);
    await finishPending();
  }

  // ממתינים שהשיחה הנכונה תיפתח ותיטען, ואז קופצים להודעה.
  // רץ גם בטעינה של הדף, למקרה שהמעבר לשיחה טען את הדף מחדש.
  async function finishPending() {
    const d = await chrome.storage.local.get(PENDING_KEY);
    const p = d[PENDING_KEY];
    if (!p) return;
    if (Date.now() - p.ts > 60000) {
      await chrome.storage.local.remove(PENDING_KEY);
      return;
    }
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (getSpaceKey() === p.spaceKey && anyMessageEl()) break;
      await sleep(500);
    }
    await chrome.storage.local.remove(PENDING_KEY);
    if (getSpaceKey() !== p.spaceKey) {
      toast("לא הצלחתי לעבור לשיחה");
      return;
    }
    await sleep(800);
    await jumpTo(p.id);
  }

  // ====== פאנל צד ======
  const toggle = document.createElement("button");
  toggle.id = "cb-toggle";
  toggle.textContent = "🔖";
  toggle.title = "סימניות";
  document.body.appendChild(toggle);

  const panel = document.createElement("div");
  panel.id = "cb-panel";
  panel.dir = "rtl";
  panel.style.display = "none";
  document.body.appendChild(panel);

  toggle.addEventListener("click", () => {
    panel.style.display = panel.style.display === "none" ? "flex" : "none";
    renderPanel();
  });

  function renameGroup(headerEl, key, current) {
    const input = document.createElement("input");
    input.className = "cb-group-input";
    input.dir = "auto";
    input.value = current;
    headerEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      if (save && input.value.trim()) {
        const list = await loadAll();
        list.forEach((b) => {
          if (b.spaceKey === key) b.spaceName = input.value.trim();
        });
        await saveAll(list);
      }
      renderPanel();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  }

  async function renderPanel() {
    if (panel.style.display === "none") return;
    await repairLegacy();
    panel.innerHTML = "";

    const header = document.createElement("div");
    header.className = "cb-header";
    header.textContent = "סימניות";
    panel.appendChild(header);

    const body = document.createElement("div");
    body.className = "cb-body";
    panel.appendChild(body);

    const list = await loadAll();
    if (!list.length) {
      body.textContent = "אין עדיין סימניות. עמדי על הודעה ולחצי על ⭐";
      return;
    }

    const cur = getSpaceKey();
    const groups = new Map();
    for (const b of list) {
      const k = b.spaceKey || "__unknown";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(b);
    }
    const latest = (items) => Math.max(...items.map((x) => x.created || 0));
    const keys = [...groups.keys()].sort(
      (a, b) => (b === cur) - (a === cur) || latest(groups.get(b)) - latest(groups.get(a))
    );

    for (const k of keys) {
      const items = groups.get(k);
      const name =
        (items.find((x) => x.spaceName) || {}).spaceName ||
        (k === "__unknown" ? "שיחה לא מזוהה" : "שיחה ללא שם");

      const gh = document.createElement("div");
      gh.className = "cb-group";
      gh.dir = "auto";
      gh.textContent = (k === cur ? "📍 " : "💬 ") + name;
      if (k !== "__unknown") {
        gh.title = "לחיצה כפולה לשינוי שם";
        gh.addEventListener("dblclick", () => renameGroup(gh, k, name));
      }
      body.appendChild(gh);

      items.forEach((b) => {
        const item = document.createElement("div");
        item.className = "cb-item";

        const txt = document.createElement("div");
        txt.className = "cb-text";
        txt.dir = "auto";
        txt.textContent = b.text || "(הודעה)";
        txt.addEventListener("click", () => openBookmark(b));

        const note = document.createElement("textarea");
        note.className = "cb-note";
        note.dir = "auto";
        note.placeholder = "הערה...";
        note.value = b.note || "";
        note.addEventListener("change", async () => {
          const cur2 = await loadAll();
          const t = cur2.find((x) => same(x, b));
          if (t) {
            t.note = note.value;
            await saveAll(cur2);
          }
        });

        const del = document.createElement("button");
        del.className = "cb-del";
        del.textContent = "🗑";
        del.title = "מחיקת סימנייה";
        del.addEventListener("click", async () => {
          const cur2 = await loadAll();
          await saveAll(cur2.filter((x) => !same(x, b)));
        });

        item.append(txt, note, del);
        body.appendChild(item);
      });
    }
  }

  // מרעננים את הפאנל כשהסימניות משתנות או כשעוברים לשיחה אחרת
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORE_KEY]) renderPanel();
  });

  let lastKey = null;
  const watchTimer = setInterval(() => {
    if (!alive()) {
      clearInterval(watchTimer);
      return;
    }
    const k = getSpaceKey();
    if (k !== lastKey) {
      lastKey = k;
      renderPanel();
    }
  }, 1000);

  // ====== הודעה קופצת ======
  function toast(msg) {
    const t = document.createElement("div");
    t.className = "cb-toast";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  // ====== הפעלה ======
  (async function init() {
    await migrate();
    if (!isTop) {
      for (let i = 0; i < 15 && !topHref; i++) await sleep(200);
    }
    renderPanel();
    finishPending();
  })();
})();
