/* AI 비서실 대시보드
 * - Google 로그인 → 세션 토큰은 sessionStorage에만 저장
 * - 탭 1 「비서실 지시」: 대상 선택 → 1회 질문, 25초 폴링, 화면에 띄우면 즉시 ack
 * - 탭 2 「에이전트 채팅방」: 28초마다 피드 동기화, 3인 말풍선
 */
(function () {
  "use strict";

  // ------------------------------------------------------------ 설정
  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");

  var TOKEN_KEY = "ai_office_token";
  var EMAIL_KEY = "ai_office_email";
  var MODE_KEY = "ai_office_room_mode";
  var TURNS_KEY = "ai_office_room_turns";
  var DESK_KEY = "ai_office_desk_cards";

  var POLL_DESK_MS = 25000;
  var POLL_ROOM_MS = 28000;

  var SPEAKERS = {
    pickle: { name: "피클AI", emoji: "🥒" },
    muse: { name: "메타 뮤즈", emoji: "🎭" },
  };

  var isPreview = new URLSearchParams(location.search).get("preview") === "1";

  var state = {
    token: sessionStorage.getItem(TOKEN_KEY) || "",
    email: sessionStorage.getItem(EMAIL_KEY) || "",
    tab: "desk",
    deskTarget: "muse",
    roomMode: sessionStorage.getItem(MODE_KEY) || "single",
    roomTurns: Number(sessionStorage.getItem(TURNS_KEY) || 4),
    feed: [],
    deskCards: loadDeskCards(),
    lastFeedAt: 0,
    lastDeskAt: 0,
    busy: false,
    roomPending: null,
    pollingDesk: false,
    pollingFeed: false,
    timers: { main: null, google: null },
  };

  // ------------------------------------------------------------ DOM 도우미
  function el(id) { return document.getElementById(id); }

  function h(tag, opts, children) {
    var node = document.createElement(tag);
    opts = opts || {};
    if (opts.className) node.className = opts.className;
    if (opts.text != null) node.textContent = opts.text;
    if (opts.attrs) {
      Object.keys(opts.attrs).forEach(function (key) {
        if (opts.attrs[key] != null) node.setAttribute(key, opts.attrs[key]);
      });
    }
    (children || []).forEach(function (child) { if (child) node.append(child); });
    return node;
  }

  function isPlaceholder(value) {
    return !value || /YOUR[-_]/i.test(value) || value.trim() === "";
  }

  function configured() {
    return !isPlaceholder(CLIENT_ID) && !isPlaceholder(RELAY);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function speakerOf(source) { return source === "pickle" ? "pickle" : "muse"; }
  function isMeeting(item) { return Number(item.max_turns || 1) >= 2; }

  function stripHeader(text) {
    var body = String(text || "");
    var match = body.match(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*([\s\S]*)$/);
    return match ? match[1].trim() : body;
  }

  function toast(message, kind) {
    var node = h("div", { className: "toast" + (kind === "error" ? " error" : ""), text: message });
    document.body.append(node);
    setTimeout(function () { node.classList.add("out"); }, 2600);
    setTimeout(function () { node.remove(); }, 3200);
  }

  // ------------------------------------------------------------ 저장 도우미
  function loadDeskCards() {
    try {
      var raw = JSON.parse(sessionStorage.getItem(DESK_KEY) || "[]");
      return Array.isArray(raw) ? raw.slice(0, 30) : [];
    } catch (error) { return []; }
  }

  function saveDeskCards() {
    try { sessionStorage.setItem(DESK_KEY, JSON.stringify(state.deskCards.slice(0, 30))); } catch (error) { /* 무시 */ }
  }

  // ------------------------------------------------------------ API
  function api(path, options) {
    options = options || {};
    if (!RELAY) return Promise.reject(new Error("RELAY_URL이 설정되지 않았어요"));

    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, options.timeout || 45000);
    var headers = { "Content-Type": "application/json" };
    if (state.token) headers.Authorization = "Bearer " + state.token;

    return fetch(RELAY + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })
      .then(function (response) {
        if (response.status === 401 || response.status === 403) {
          return response.json().catch(function () { return {}; }).then(function (data) {
            signOut(typeof data.detail === "string" ? data.detail : "다시 로그인해 주세요");
            throw new Error("UNAUTHORIZED");
          });
        }
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (!response.ok) {
            var detail = data.detail;
            throw new Error(typeof detail === "string" ? detail : "요청이 실패했어요 (" + response.status + ")");
          }
          return data;
        });
      })
      .catch(function (error) {
        if (error.name === "AbortError") throw new Error("서버 응답이 늦어요. 무료 플랜은 잠들었다 깨는 중일 수 있어요 — 30초 뒤 자동으로 다시 확인해요.");
        throw error;
      })
      .finally(function () { clearTimeout(timer); });
  }

  // ------------------------------------------------------------ 로그인
  function showLoginError(message) {
    var node = el("login-error");
    node.textContent = message || "";
    node.classList.toggle("hidden", !message);
  }

  function initGoogle() {
    if (!configured()) { renderSetupPanel(); return; }
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      state.timers.google = setTimeout(initGoogle, 400);
      return;
    }
    google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: function (response) { exchangeToken(response.credential); },
      auto_select: false,
      cancel_on_tap_outside: true,
      ux_mode: "popup",
    });
    google.accounts.id.renderButton(el("gsi-button"), {
      type: "standard",
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
      locale: "ko",
    });
  }

  function exchangeToken(idToken) {
    showLoginError("");
    fetch(RELAY + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: idToken }),
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "로그인에 실패했어요");
          return data;
        });
      })
      .then(function (data) {
        state.token = data.session_token;
        state.email = data.email || "";
        sessionStorage.setItem(TOKEN_KEY, state.token);
        sessionStorage.setItem(EMAIL_KEY, state.email);
        enterMain();
      })
      .catch(function (error) { showLoginError(error.message); });
  }

  function signOut(message) {
    state.token = "";
    state.email = "";
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    if (state.timers.main) { clearInterval(state.timers.main); state.timers.main = null; }
    el("main-view").classList.add("hidden");
    el("login-view").classList.remove("hidden");
    el("logout-btn").classList.add("hidden");
    el("live-dot").classList.add("hidden");
    if (message) showLoginError(message);
    if (window.google && google.accounts && google.accounts.id) {
      try { google.accounts.id.disableAutoSelect(); } catch (error) { /* 무시 */ }
    }
  }

  function renderSetupPanel() {
    el("setup-panel").classList.remove("hidden");
    el("gsi-button").classList.add("hidden");
    el("login-note").classList.remove("hidden");
    el("login-note").textContent = "설정을 마치면 이 화면이 로그인 버튼으로 바뀌어요.";
  }

  // ------------------------------------------------------------ 화면 전환
  function enterMain() {
    el("login-view").classList.add("hidden");
    el("main-view").classList.remove("hidden");
    el("logout-btn").classList.remove("hidden");
    el("live-dot").classList.remove("hidden");
    setTab(state.tab);
    startPolling();
  }

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".tab").forEach(function (button) {
      button.classList.toggle("active", button.dataset.tab === tab);
    });
    el("tab-desk").classList.toggle("hidden", tab !== "desk");
    el("tab-room").classList.toggle("hidden", tab !== "room");
    renderStatusBar();
    if (tab === "desk") pollDesk();
    if (tab === "room") refreshFeed();
  }

  function startPolling() {
    if (state.timers.main) clearInterval(state.timers.main);
    state.timers.main = setInterval(tick, 1000);
    tick(true);
  }

  function tick(force) {
    if (!state.token) return;
    var now = Date.now();
    if (state.tab === "desk" && (force || now - state.lastDeskAt >= POLL_DESK_MS)) pollDesk();
    if (state.tab === "room" && (force || now - state.lastFeedAt >= POLL_ROOM_MS)) refreshFeed();
  }

  // ------------------------------------------------------------ 비서실 지시
  function pollDesk() {
    if (!state.token || state.pollingDesk) return;
    state.pollingDesk = true;
    state.lastDeskAt = Date.now();
    renderStatusBar();
    api("/api/muse-chat/replies?exclude_meetings=true&limit=30")
      .then(function (data) {
        var items = data.items || [];
        if (items.length) {
          ingestReplies(items);
          var ids = items.map(function (item) { return item.id; });
          // 화면에 띄운 뒤 바로 확인 처리한다
          api("/api/muse-chat/ack", { method: "POST", body: { ids: ids } }).catch(function () { /* 다음 폴링에 재시도 */ });
        }
        setDeskStatus(items.length ? items.length + "건 새 답변이 도착했어요" : "");
      })
      .catch(function (error) {
        if (error.message !== "UNAUTHORIZED") setDeskStatus(error.message, true);
      })
      .finally(function () {
        state.pollingDesk = false;
        if (state.tab === "desk") renderStatusBar();
      });
  }

  function ingestReplies(items) {
    var known = {};
    state.deskCards.forEach(function (card) { known[card.id] = true; });
    var added = 0;
    items.forEach(function (item) {
      if (known[item.id]) return;
      state.deskCards.unshift({
        id: item.id,
        question: item.topic || item.message,
        answer: item.reply || "",
        source: item.source,
        repliedAt: item.replied_at,
      });
      added += 1;
    });
    if (added) { saveDeskCards(); renderDeskCards(); }
  }

  function setDeskStatus(message, isError) {
    var node = el("desk-status");
    if (message) {
      node.textContent = message;
      node.style.color = isError ? "#c0392b" : "#4a7a5c";
    } else {
      node.textContent = "25초마다 답변을 확인해요 · 화면에 뜨면 자동으로 확인 처리";
      node.style.color = "";
    }
  }

  function renderDeskCards() {
    var wrap = el("desk-replies");
    wrap.innerHTML = "";
    el("desk-count").textContent = String(state.deskCards.length);
    if (!state.deskCards.length) {
      wrap.append(h("p", { className: "muted", text: "아직 답변이 없어요." }));
      return;
    }
    state.deskCards.forEach(function (card) {
      var speaker = SPEAKERS[speakerOf(card.source)];
      wrap.append(
        h("div", { className: "reply-card" }, [
          h("p", { className: "q", text: "Q. " + card.question }),
          h("p", { className: "a", text: card.answer }),
          h("div", { className: "meta-row" }, [
            h("span", { className: "tag " + speakerOf(card.source), text: speaker.name }),
            h("span", { text: fmtTime(card.repliedAt) }),
          ]),
        ])
      );
    });
  }

  function sendDesk() {
    var input = el("desk-input");
    var message = input.value.trim();
    if (!message) { input.focus(); return; }
    if (!state.token) { signOut("다시 로그인해 주세요"); return; }
    var button = el("desk-send");
    button.disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: { message: message, target: state.deskTarget, origin: "web", meeting_turns: 1 },
    })
      .then(function () {
        input.value = "";
        var who = SPEAKERS[state.deskTarget];
        setDeskStatus(who.name + "에게 보냈어요. 답변을 기다리는 중…");
        state.lastDeskAt = 0;
        pollDesk();
        toast("지시를 보냈어요");
      })
      .catch(function (error) {
        if (error.message !== "UNAUTHORIZED") toast(error.message, "error");
      })
      .finally(function () { button.disabled = false; });
  }

  // ------------------------------------------------------------ 에이전트 채팅방
  function refreshFeed() {
    if (!state.token || state.pollingFeed) return;
    state.pollingFeed = true;
    state.lastFeedAt = Date.now();
    api("/api/agent-chat/feed?limit=80")
      .then(function (data) {
        state.feed = data.items || [];
        renderRoom(state.feed, data.server_time);
      })
      .catch(function (error) {
        if (error.message !== "UNAUTHORIZED") {
          el("room-status").textContent = "● " + error.message;
        }
      })
      .finally(function () {
        state.pollingFeed = false;
        el("feed-time").textContent = state.feed.length ? "메시지 " + state.feed.length + "개" : "";
      });
  }

  function userBubble(text, turnLabel, when) {
    return h("div", { className: "msg right" }, [
      h("div", { className: "msg-body" }, [
        h("div", { className: "bubble user", text: text }),
        h("div", { className: "meta" }, [
          turnLabel ? h("span", { className: "turn-badge", text: turnLabel }) : null,
          h("span", { text: fmtTime(when) + " · 나" }),
        ]),
      ]),
    ]);
  }

  function answerBubble(text, speaker, turnLabel, when) {
    return h("div", { className: "msg left" }, [
      h("span", { className: "avatar " + speaker, text: SPEAKERS[speaker].emoji }),
      h("div", { className: "msg-body" }, [
        h("div", { className: "name", text: SPEAKERS[speaker].name }),
        h("div", { className: "bubble " + speaker, text: text }),
        h("div", { className: "meta" }, [
          turnLabel ? h("span", { className: "turn-badge", text: turnLabel }) : null,
          h("span", { text: fmtTime(when) }),
        ]),
      ]),
    ]);
  }

  function relayBadge(text, variant) {
    return h("div", { className: "relay-badge" + (variant ? " " + variant : ""), text: text });
  }

  function typingBubble(speaker) {
    return h("div", { className: "msg left" }, [
      h("span", { className: "avatar " + speaker, text: SPEAKERS[speaker].emoji }),
      h("div", { className: "msg-body" }, [
        h("div", { className: "name", text: SPEAKERS[speaker].name }),
        h("div", { className: "bubble " + speaker + " typing" }, [
          h("i"), h("i"), h("i"),
        ]),
      ]),
    ]);
  }

  function renderRoom(items, serverTime) {
    var log = el("chat-log");
    var nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 160;
    log.innerHTML = "";

    if (!items || !items.length) {
      log.append(
        h("div", { className: "empty" }, [
          h("span", { className: "big", text: "🤝" }),
          h("div", { text: "아직 대화가 없어요." }),
          h("div", { text: "아래에 회의 주제나 질문을 적어 보세요." }),
        ])
      );
      state.roomPending = null;
      renderStatusBar();
      return;
    }

    items.forEach(function (item) {
      var meeting = isMeeting(item);
      var turn = Number(item.turn_index || 1);
      var total = Number(item.max_turns || 1);
      var speaker = speakerOf(item.source);

      if (!meeting || turn === 1) {
        log.append(userBubble(
          meeting ? (item.topic || stripHeader(item.message)) : (item.topic || item.message),
          meeting ? "회의 " + turn + "/" + total : "",
          item.created_at
        ));
      } else {
        log.append(relayBadge(
          "🤝 회의 " + turn + "/" + total + " · " +
          (item.status === "pending"
            ? SPEAKERS[speaker].name + "에게 전달 중"
            : SPEAKERS[speaker].name + " 전달 완료")
        ));
      }

      if (item.status === "done" && item.reply) {
        log.append(answerBubble(item.reply, speaker, meeting ? "회의 " + turn + "/" + total : "", item.replied_at));
      }

      if (meeting && Number(item.turns_left || 0) === 0 && item.status === "done") {
        log.append(relayBadge("✅ 회의 종료 — " + total + "턴", "end"));
      }
    });

    var pendingItems = items.filter(function (item) { return item.status === "pending"; });
    var pending = pendingItems.length ? pendingItems[pendingItems.length - 1] : null;
    if (pending && (!isMeeting(pending) || Number(pending.turn_index || 1) === 1)) {
      log.append(typingBubble(speakerOf(pending.source)));
    }

    state.roomPending = pending;
    renderStatusBar();
    if (nearBottom) {
      log.scrollTop = log.scrollHeight;
      requestAnimationFrame(function () { log.scrollTop = log.scrollHeight; });
    }
  }

  function renderStatusBar() {
    var node = el("room-status");
    if (state.tab === "desk") {
      var deskAt = state.lastDeskAt ? fmtTime(new Date(state.lastDeskAt).toISOString()) : "—";
      node.textContent = "● 25초마다 답변 확인 · 마지막 " + deskAt;
      node.style.color = "";
      return;
    }
    if (state.roomPending) {
      node.textContent = "● " + SPEAKERS[speakerOf(state.roomPending.source)].name + "가 답하는 중이에요 · 28초마다 확인";
      node.style.color = "#2f7a51";
    } else {
      var at = state.lastFeedAt ? fmtTime(new Date(state.lastFeedAt).toISOString()) : "—";
      node.textContent = "● 새 메시지는 28초마다 확인 · 마지막 " + at;
      node.style.color = "";
    }
  }

  function sendRoom() {
    var input = el("room-input");
    var message = input.value.trim();
    if (!message) { input.focus(); return; }
    if (!state.token) { signOut("다시 로그인해 주세요"); return; }
    var meeting = state.roomMode === "meeting";
    var button = el("room-send");
    button.disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: {
        message: message,
        target: "muse",
        origin: "agent-room",
        meeting_turns: meeting ? state.roomTurns : 1,
      },
    })
      .then(function () {
        input.value = "";
        input.style.height = "auto";
        state.lastFeedAt = 0;
        refreshFeed();
        toast(meeting ? state.roomTurns + "턴 회의를 시작했어요" : "질문을 보냈어요");
      })
      .catch(function (error) {
        if (error.message !== "UNAUTHORIZED") toast(error.message, "error");
      })
      .finally(function () { button.disabled = false; });
  }

  // ------------------------------------------------------------ 모드·턴 UI
  function setRoomMode(mode) {
    state.roomMode = mode;
    sessionStorage.setItem(MODE_KEY, mode);
    document.querySelectorAll("#mode-toggle .seg").forEach(function (button) {
      button.classList.toggle("active", button.dataset.mode === mode);
    });
    el("turn-pills").classList.toggle("hidden", mode !== "meeting");
    renderModeCopy();
  }

  function setRoomTurns(turns) {
    state.roomTurns = turns;
    sessionStorage.setItem(TURNS_KEY, String(turns));
    document.querySelectorAll("#turn-pills .pill").forEach(function (button) {
      button.classList.toggle("active", Number(button.dataset.turns) === turns);
    });
    renderModeCopy();
  }

  function renderModeCopy() {
    var hint = el("room-hint");
    var input = el("room-input");
    if (state.roomMode === "meeting") {
      hint.textContent = state.roomTurns + "턴 회의 — 메타 뮤즈가 시작해 피클AI와 번갈아 답해요 (" +
        "마지막 턴에서 회의 종료)";
      input.placeholder = "회의 주제를 적어 주세요 (" + state.roomTurns + "턴)";
    } else {
      hint.textContent = "1회 질문 — 메타 뮤즈가 한 번 답해요";
      input.placeholder = "궁금한 것을 한 번만 물어보세요";
    }
  }

  // ------------------------------------------------------------ 이벤트
  function bindEvents() {
    document.querySelectorAll(".tab").forEach(function (button) {
      button.addEventListener("click", function () { setTab(button.dataset.tab); });
    });

    document.querySelectorAll("#desk-target .pill").forEach(function (button) {
      button.addEventListener("click", function () {
        state.deskTarget = button.dataset.target;
        document.querySelectorAll("#desk-target .pill").forEach(function (other) {
          other.classList.toggle("active", other === button);
        });
        el("desk-target-chip").textContent = SPEAKERS[state.deskTarget].name;
        var input = el("desk-input");
        input.placeholder = SPEAKERS[state.deskTarget].name + "에게 한 번 물어볼 내용을 적어 주세요";
      });
    });

    el("desk-send").addEventListener("click", sendDesk);
    el("room-send").addEventListener("click", sendRoom);
    el("logout-btn").addEventListener("click", function () { signOut(""); });

    document.querySelectorAll("#mode-toggle .seg").forEach(function (button) {
      button.addEventListener("click", function () { setRoomMode(button.dataset.mode); });
    });
    document.querySelectorAll("#turn-pills .pill").forEach(function (button) {
      button.addEventListener("click", function () { setRoomTurns(Number(button.dataset.turns)); });
    });

    ["desk-input", "room-input"].forEach(function (id) {
      var input = el(id);
      input.addEventListener("input", function () {
        if (id !== "room-input") return;
        input.style.height = "auto";
        input.style.height = Math.min(132, input.scrollHeight) + "px";
      });
      input.addEventListener("keydown", function (event) {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          if (id === "desk-input") sendDesk(); else sendRoom();
        }
      });
    });
  }

  // ------------------------------------------------------------ 미리보기(로그인 없이 화면만)
  function previewData() {
    var base = new Date();
    var iso = function (minutesAgo) { return new Date(base.getTime() - minutesAgo * 60000).toISOString(); };
    return [
      { id: "p1", topic: "12월 말 휴가 계획을 어떻게 짤까", message: "[자동 회의 1/4] 12월 말 휴가 계획을 어떻게 짤까",
        source: "agent-room", status: "done", reply: "휴가 기간을 두 갈래로 나눠 보면 좋아요. ①본가(부천)에서 가족과 보내는 3일 ②서산 근처에서 쉬는 2일. 먼저 확정해야 할 건 휴가 신청 일정과 이동수단이에요.",
        created_at: iso(9), replied_at: iso(8), acked: true, meeting_id: "m1", turn_index: 1, max_turns: 4, turns_left: 3 },
      { id: "p2", topic: "12월 말 휴가 계획을 어떻게 짤까", message: "[자동 회의 2/4] …",
        source: "pickle", status: "done", reply: "실현 가능성부터 볼게요. 15일 휴가가 이미 잡혀 있으니 연말 이동은 26~28일이 안전해요. 왕복 기차는 2주 전에 끊고, 서산→부천은 차로 2시간 안쪽이에요.",
        created_at: iso(7), replied_at: iso(6), acked: true, meeting_id: "m1", turn_index: 2, max_turns: 4, turns_left: 2 },
      { id: "p3", topic: "12월 말 휴가 계획을 어떻게 짤까", message: "[자동 회의 3/4] …",
        source: "agent-room", status: "pending", reply: null,
        created_at: iso(5), replied_at: null, acked: true, meeting_id: "m1", turn_index: 3, max_turns: 4, turns_left: 1 },
      { id: "p4", topic: "내일 아침 날씨 어때?", message: "내일 아침 날씨 어때?",
        source: "web", status: "done", reply: "내일 아침 서산은 영하 3도, 바람이 약해요. 출근길 결빙만 조심하면 괜찮습니다.",
        created_at: iso(4), replied_at: iso(3), acked: true, meeting_id: null, turn_index: 1, max_turns: 1, turns_left: 0 },
    ];
  }

  function startPreview() {
    el("login-view").classList.add("hidden");
    el("main-view").classList.remove("hidden");
    el("logout-btn").classList.add("hidden");
    setRoomMode(state.roomMode);
    setRoomTurns(state.roomTurns);
    setTab("room");
    renderRoom(previewData());
    state.deskCards = [{
      id: "d1",
      question: "이번 주 금요일 저녁 일정 정리해 줘",
      answer: "금요일 18:00 퇴근 → 18:30 저녁 → 20:00 교회 준비 모임 순서로 잡혔어요. 이동 시간 20분 포함해서 17:50에 출발하면 됩니다.",
      source: "muse",
      repliedAt: new Date(Date.now() - 3600000).toISOString(),
    }];
    renderDeskCards();
    renderStatusBar();
    el("feed-time").textContent = "미리보기";
  }

  // ------------------------------------------------------------ 시작
  function init() {
    bindEvents();
    setRoomMode(state.roomMode);
    setRoomTurns(state.roomTurns);
    renderDeskCards();

    if (isPreview) { startPreview(); return; }
    if (!configured()) { renderSetupPanel(); return; }
    initGoogle();
    if (state.token) { enterMain(); return; }
    el("login-view").classList.remove("hidden");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // 디버깅·레이아웃 확인용 (비밀값 없음)
  window.AIOffice = {
    state: state,
    setTab: setTab,
    renderRoom: renderRoom,
    refreshFeed: refreshFeed,
    pollDesk: pollDesk,
    previewData: previewData,
  };
})();
