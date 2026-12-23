// ============================================================
//  AI 英语口语教练 —— 前端逻辑
//  通过本地后端 server.py 调用 Claude 真实模型。
// ============================================================

// ---------------- 场景数据 ----------------
const SCENARIOS = [
  { id: "interview", emoji: "💼", title: "英文面试", desc: "AI 扮演面试官",
    persona: "Interviewer（面试官）", topic: "job interview English",
    greeting: "Hello! Thank you for coming in today. Could you tell me a little about yourself?" },
  { id: "restaurant", emoji: "🍽️", title: "餐厅点餐", desc: "AI 扮演服务员",
    persona: "Waiter（服务员）", topic: "ordering food at a restaurant",
    greeting: "Good evening! Welcome to our restaurant. Can I get you something to drink?" },
  { id: "intro", emoji: "🙋", title: "自我介绍", desc: "AI 扮演友好语伴",
    persona: "Friendly partner（友好语伴）", topic: "introducing yourself",
    greeting: "Hi! Nice to meet you. What's your name, and what do you do?" },
  { id: "travel", emoji: "🧭", title: "旅行问路", desc: "AI 扮演游客中心",
    persona: "Visitor center staff（游客中心）", topic: "travel and asking for directions",
    greeting: "Hi there! How can I help you today?" },
  { id: "doctor", emoji: "🏥", title: "医院看病", desc: "AI 扮演医生",
    persona: "Doctor（医生）", topic: "seeing a doctor",
    greeting: "Hi, what seems to be the problem today?" },
  { id: "shopping", emoji: "🛍️", title: "商场购物", desc: "AI 扮演店员",
    persona: "Shop assistant（店员）", topic: "shopping at a store",
    greeting: "Hello! Welcome to our store. Can I help you find something?" },
];

// ---------------- 状态 ----------------
const state = {
  scenario: null,
  history: [],       // {role:'user'|'ai', text}
  mode: "chat",      // chat | mcq | fill | report
  busy: false,
  quizAnswered: false,
  user: "",          // 进入页填的名字
  personalKey: "",   // 自带 API key（覆盖默认 key）
  personalAzureKey: "",     // 可选：自带 Azure key
  personalAzureRegion: "",  // 可选：Azure 区域
  level: "",                // 年级/水平（用于难度适配）
};

// ---------------- DOM ----------------
const $ = (sel) => document.querySelector(sel);
const chatEl = $("#chat");
const inputEl = $("#user-input");
const sendBtn = $("#send-btn");
const hintBtn = $("#hint-btn");
const micBtn = $("#mic-btn");
const ttsToggle = $("#tts-toggle");
const voiceSelect = $("#voice-select");
const micToast = $("#mic-toast");
const micHint = $("#mic-hint");
const formEl = $("#input-form");
const feedbackEl = $("#feedback");
const dictTip = $("#dict-tip");

// ---------------- 工具 ----------------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// 学习者画像（用于对话记忆：AI 记住你的练习历史与常犯错误）
function buildProfile() {
  const list = store.load().filter((r) => (r.user || "") === (state.user || ""));
  const chats = list.filter((r) => r.type === "chat");
  if (!chats.length) return "";
  const errMap = {};
  chats.forEach((r) => ((r.feedback && r.feedback.errors) || []).forEach((e) => { const t = e.type || "其他"; errMap[t] = (errMap[t] || 0) + 1; }));
  const topErrs = Object.entries(errMap).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t).join("、");
  const scenarios = [...new Set(chats.map((r) => r.scenario))].join("、");
  return `已完成 ${chats.length} 轮对话练习；常见错误：${topErrs || "暂无"}；练过的场景：${scenarios || "暂无"}。`;
}

async function api(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(Object.assign({}, body, { user: state.user || "", apiKey: state.personalKey || "", azureKey: state.personalAzureKey || "", azureRegion: state.personalAzureRegion || "", level: state.level || "", profile: buildProfile() })),
  });
  const data = await res.json().catch(() => ({}));
  if (data.error) throw new Error(data.message || data.error);
  return data;
}

function setBusy(busy) {
  state.busy = busy;
  sendBtn.disabled = busy || !state.scenario;
  hintBtn.disabled = busy || !state.scenario;
  micBtn.disabled = busy;
  sendBtn.textContent = busy ? "…" : "发送";
}

// ---------------- 页签切换 ----------------
const PANELS = { chat: "#panel-chat", mcq: "#panel-mcq", fill: "#panel-fill", match: "#panel-match", test: "#panel-test", exam: "#panel-exam", pron: "#panel-pron", targeted: "#panel-targeted", report: "#panel-report" };

function switchToTab(mode) {
  if (state.mode === "match" && mode !== "match") saveUnfinishedMatch();
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === mode));
  state.mode = mode;
  for (const [m, sel] of Object.entries(PANELS)) $(sel).hidden = m !== mode;
  updateMicHint();
  if (mode === "report") renderReport();
  if (mode === "mcq") loadQuiz("mcq");
  if (mode === "fill") loadQuiz("fill");
  if (mode === "test") renderTest();
  if (mode === "exam") renderExam();
  if (mode === "pron") renderPron();
  if (mode === "match") loadMatch();
  if (mode === "targeted") { resetTargeted(); renderTargeted(); }
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => switchToTab(tab.dataset.tab));
});

// ---------------- 场景 ----------------
function renderScenarios() {
  const listEl = $("#scenario-list");
  listEl.innerHTML = "";
  SCENARIOS.forEach((sc) => {
    const el = document.createElement("div");
    el.className = "scenario-card" + (state.scenario && sc.id === state.scenario.id ? " active" : "");
    el.innerHTML = `<span class="sc-emoji">${sc.emoji}</span><div class="sc-title">${sc.title}</div><div class="sc-desc">${sc.desc}</div>`;
    el.addEventListener("click", () => selectScenario(sc));
    listEl.appendChild(el);
  });
}

function selectScenario(sc) {
  state.scenario = sc;
  state.history = [];
  state.quizAnswered = false;
  renderScenarios();

  chatEl.innerHTML = "";
  addSystem(`已进入场景「${sc.title}」—— ${sc.persona}`);
  addMessage("ai", sc.greeting);

  inputEl.disabled = false;
  setBusy(false);
  inputEl.focus();

  if (state.mode === "mcq") loadQuiz("mcq");
  if (state.mode === "fill") loadQuiz("fill");
}

// ---------------- 消息（含点击翻译） ----------------
function wordSpans(text) {
  const frag = document.createDocumentFragment();
  const tokens = String(text).split(/(\s+)/);
  tokens.forEach((tok) => {
    if (/^\s+$/.test(tok)) {
      frag.appendChild(document.createTextNode(tok));
      return;
    }
    const span = document.createElement("span");
    span.className = "word";
    span.textContent = tok;
    span.addEventListener("click", (e) => { e.stopPropagation(); translateWord(tok, span); });
    frag.appendChild(span);
  });
  return frag;
}

function addMessage(role, text) {
  const el = document.createElement("div");
  el.className = "msg " + role;
  const who = role === "user" ? "你" : role === "ai" ? "AI" : "";
  if (who) {
    const w = document.createElement("span");
    w.className = "who";
    w.textContent = who;
    el.appendChild(w);
  }
  if (role === "ai") {
    const spk = document.createElement("button");
    spk.className = "speak-btn";
    spk.textContent = "🔊";
    spk.title = "朗读这段";
    spk.addEventListener("click", (e) => { e.stopPropagation(); speak(text); });
    el.appendChild(spk);

    const fr = document.createElement("button");
    fr.className = "speak-btn";
    fr.textContent = "🎙️";
    fr.title = "跟读打分";
    fr.addEventListener("click", (e) => { e.stopPropagation(); followRead(text); });
    el.appendChild(fr);
  }
  el.appendChild(wordSpans(text));
  chatEl.appendChild(el);
  chatEl.scrollTop = chatEl.scrollHeight;
  return el;
}

function addSystem(text) {
  const el = document.createElement("div");
  el.className = "msg system";
  el.textContent = text;
  chatEl.appendChild(el);
  chatEl.scrollTop = chatEl.scrollHeight;
  return el;
}

// ---------------- 点击翻译 ----------------
async function translateWord(raw, el) {
  const word = String(raw).replace(/^[^a-zA-Z']+|[^a-zA-Z']+$/g, "").toLowerCase();
  if (!word) return;

  const local = DICT[word];
  if (local) {
    showDictTip(el, word, local, "");
    return;
  }

  showDictTip(el, word, "查询中…", "");
  try {
    const data = await api("/api/translate", { word });
    const example = data.example ? `${data.example}　${data.exampleZh || ""}` : "";
    showDictTip(el, word, data.translation || "（未查到）", example);
  } catch (e) {
    showDictTip(el, word, "查不到", "");
  }
}

function showDictTip(anchor, word, translation, example) {
  dictTip.hidden = false;
  dictTip.innerHTML = `<span class="t-word">${escapeHtml(word)}</span>${escapeHtml(translation)}${example ? `<div class="t-example">${escapeHtml(example)}</div>` : ""}`;
  const r = anchor.getBoundingClientRect();
  const tipW = dictTip.offsetWidth || 200;
  let left = Math.min(r.left + window.scrollX, window.innerWidth - tipW - 10);
  left = Math.max(10, left);
  dictTip.style.left = left + "px";
  dictTip.style.top = (r.bottom + window.scrollY + 6) + "px";
}

document.addEventListener("click", (e) => {
  if (!e.target.classList || !e.target.classList.contains("word")) dictTip.hidden = true;
});

// ---------------- 对话 ----------------
async function handleSend(textOverride) {
  const text = (textOverride !== undefined ? textOverride : inputEl.value).trim();
  if (!text || !state.scenario || state.busy) return;

  addMessage("user", text);
  state.history.push({ role: "user", text });
  if (!textOverride) inputEl.value = "";
  setBusy(true);
  const thinking = addSystem("AI 正在思考…");

  try {
    const prev = state.history.slice(0, -1);
    const data = await api("/api/chat", { scenario: state.scenario, history: prev, userText: text });
    thinking.remove();
    addMessage("ai", data.reply);
    state.history.push({ role: "ai", text: data.reply });
    if (autoSpeak) speak(data.reply);
    renderFeedback(data.feedback);
    store.add({
      type: "chat", scenario: state.scenario.title, userText: text, aiText: data.reply,
      feedback: data.feedback, time: Date.now(),
    });
  } catch (e) {
    thinking.remove();
    addSystem("⚠️ " + e.message);
  } finally {
    setBusy(false);
  }
}

formEl.addEventListener("submit", (e) => { e.preventDefault(); handleSend(); });
hintBtn.addEventListener("click", () => {
  if (state.scenario && !state.busy) {
    handleSend("Can you give me a hint? Please tell me one useful word and ask me to make a sentence with it.");
  }
});

// ---------------- 语音：朗读（TTS）与语音输入（STT） ----------------
let autoSpeak = true;
let selectedVoice = null;

// 加载系统里可用的英语声音，优先选更自然的高质量声音
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  const en = window.speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().startsWith("en"));
  if (!en.length) { voiceSelect.hidden = true; return; }
  voiceSelect.hidden = false;
  voiceSelect.innerHTML = en.map((v) => `<option value="${v.name}">${v.name}</option>`).join("");
  const preferred = ["samantha", "ava", "allison", "karen", "moira", "tessa", "susan", "aria", "jenny", "neural", "natural", "enhanced", "premium", "google us english"];
  let best = null;
  for (const kw of preferred) {
    best = en.find((v) => v.name.toLowerCase().includes(kw));
    if (best) break;
  }
  best = best || en[0];
  if (best) { voiceSelect.value = best.name; selectedVoice = best; }
}
if ("speechSynthesis" in window) {
  window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
  loadVoices();
}

voiceSelect.addEventListener("change", (e) => {
  const v = (window.speechSynthesis ? window.speechSynthesis.getVoices() : []).find((x) => x.name === e.target.value);
  if (v) {
    selectedVoice = v;
    speak("Hello! This is the voice preview. I hope it sounds natural to you.");
  }
});

// 背景音乐：朗读/录音期间自动暂停，结束后恢复
let musicAutoPaused = false;
let speakToken = 0;
function pauseMusicForSpeech() {
  const a = $("#bg-music");
  if (a && !a.paused) { a.pause(); musicAutoPaused = true; }
}
function resumeMusicAfterSpeech() {
  if (musicAutoPaused) {
    const a = $("#bg-music");
    if (a && a.paused) { a.play().catch(() => {}); }
    musicAutoPaused = false;
  }
}

function speak(text) {
  if (!("speechSynthesis" in window)) return;
  const myToken = ++speakToken;
  window.speechSynthesis.cancel();
  const clean = String(text).replace(/[*_#`~]/g, "");
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = "en-US";
  u.rate = 1.0;
  u.pitch = 1.0;
  if (selectedVoice) u.voice = selectedVoice;
  pauseMusicForSpeech();
  const resume = () => { if (myToken === speakToken) resumeMusicAfterSpeech(); };
  u.onend = resume;
  u.onerror = resume;
  const words = clean.split(/\s+/).length || 1;
  setTimeout(resume, Math.max(2000, Math.min(15000, words * 500)));   // 兜底
  window.speechSynthesis.speak(u);
}

ttsToggle.addEventListener("click", () => {
  autoSpeak = !autoSpeak;
  ttsToggle.textContent = autoSpeak ? "🔊 自动朗读：开" : "🔇 自动朗读：关";
  ttsToggle.classList.toggle("off", !autoSpeak);
  if (!autoSpeak && "speechSynthesis" in window) window.speechSynthesis.cancel();
});

// 语音输入（浏览器 Web Speech API，Chrome/Safari，需联网 + 麦克风权限）
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let listening = false;

function stopListening() {
  listening = false;
  resumeMusicAfterSpeech();
  micBtn.textContent = "🎤";
  micBtn.classList.remove("recording");
  micToast.hidden = true;
}

// 语音按键气泡提示：只在「对话练习」页显示；点过语音键后本次登录不再显示
let micHintDismissed = false;

function updateMicHint() {
  const onChat = state.mode === "chat" && !micHintDismissed;
  const r = micBtn.getBoundingClientRect();
  if (onChat && r.width > 0 && r.height > 0) {
    micHint.hidden = false;
    micHint.style.left = (r.left + r.width / 2) + "px";
    micHint.style.top = (r.top - 8) + "px";
  } else {
    micHint.hidden = true;
  }
}

micBtn.addEventListener("click", () => {
  micHintDismissed = true;   // 点过之后本次登录不再提示
  micHint.hidden = true;
  if (!state.scenario) {
    addSystem("请先在上方选择一个练习场景，再点 🎤 说话。");
    return;
  }
  if (state.busy) return;
  if (listening) {
    if (recognition) recognition.stop();
    stopListening();
    return;
  }
  if (!SR) {
    addSystem("⚠️ 当前浏览器不支持语音输入，请改用 Chrome 或 Safari（需联网）。");
    return;
  }
  recognition = new SR();
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onresult = (e) => {
    const text = (e.results[0][0].transcript || "").trim();
    stopListening();
    if (text) {
      inputEl.value = text;
      handleSend();
    }
  };
  recognition.onerror = () => {
    stopListening();
    addSystem("⚠️ 语音识别失败：请检查麦克风权限或网络，也可以直接打字。");
  };
  recognition.onend = stopListening;
  pauseMusicForSpeech();
  recognition.start();
  listening = true;
  micBtn.textContent = "🔴";
  micBtn.classList.add("recording");
  micToast.hidden = false;
});

// ---------------- 反馈渲染 ----------------
function renderFeedback(fb) {
  if (!fb) { feedbackEl.innerHTML = '<p class="empty">本轮无评分。</p>'; return; }
  const scores = fb.scores || {};
  const overall = fb.overall;
  const band = fb.band || "";
  const comment = fb.comment || "";
  const errors = fb.errors || [];

  const dims = [
    ["task", "任务完成度"], ["grammar", "语法准确性"],
    ["vocab", "词汇丰富度"], ["coherence", "连贯性"],
  ];

  let html = "";
  if (overall !== null && overall !== undefined) {
    html += `<div class="overall"><span class="num">${overall}</span><span class="band">${escapeHtml(band)}</span></div>`;
    html += `<div class="score-grid">${dims.map(([k, label]) => {
      const v = scores[k] !== undefined ? scores[k] : 0;
      return `<div class="score-item"><div class="label">${label}</div><div class="value">${v}</div><div class="bar"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></div></div>`;
    }).join("")}</div>`;
  }
  if (comment) html += `<p class="comment">💬 ${escapeHtml(comment)}</p>`;
  if (errors && errors.length) {
    html += `<ul class="error-list">${errors.map((e) =>
      `<li><span class="err-type">${escapeHtml(e.type || "错误")}</span>：${escapeHtml(e.message || "")}${e.suggestion ? `<br><span class="sugg">→ 建议：${escapeHtml(e.suggestion)}</span>` : ""}</li>`
    ).join("")}</ul>`;
  } else if (overall !== null && overall !== undefined) {
    html += `<p class="muted">👍 未发现明显错误，继续保持！</p>`;
  }
  feedbackEl.innerHTML = html || '<p class="empty">本轮无评分。</p>';
}

// ---------------- 选择题 / 填空题 ----------------
async function loadQuiz(type) {
  const panel = type === "mcq" ? $("#mcq-question") : $("#fill-question");
  const btn = type === "mcq" ? $("#mcq-new-btn") : $("#fill-new-btn");
  if (!state.scenario) {
    panel.innerHTML = '<p class="empty">请先在上方选一个场景，题目会自动生成。</p>';
    return;
  }
  state.quizAnswered = false;
  btn.disabled = true;
  panel.innerHTML = '<p class="empty">出题中…</p>';
  try {
    const q = await api("/api/quiz", { scenario: state.scenario, type });
    if (type === "mcq") renderMcq(q, panel); else renderFill(q, panel);
  } catch (e) {
    panel.innerHTML = `<p class="empty">⚠️ ${escapeHtml(e.message)}</p>`;
  } finally {
    btn.disabled = false;
  }
}

function renderMcq(q, panel) {
  setStar("mcq", { id: "mcq:" + (q.question || ""), type: "mcq", scenario: state.scenario ? state.scenario.title : "", question: q.question, options: q.options, answer: q.answer, explanation: q.explanation, time: Date.now() });
  panel.innerHTML = `
    <p class="quiz-question">${escapeHtml(q.question || "")}</p>
    <div class="option-list">
      ${(q.options || []).map((o, i) => `<button class="option" data-i="${i}">${escapeHtml(o)}</button>`).join("")}
    </div>
    <div class="explain" hidden></div>`;
  const explain = panel.querySelector(".explain");
  panel.querySelectorAll(".option").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.quizAnswered) return;
      state.quizAnswered = true;
      const chosenIndex = Number(btn.dataset.i);
      const chosenLetter = "ABCD"[chosenIndex];
      const correct = chosenLetter === q.answer;
      quizScore.t += 1;
      if (correct) quizScore.c += 1;
      updateQuizScore();
      panel.querySelectorAll(".option").forEach((b) => b.disabled = true);
      // 高亮正确答案
      const answerIndex = "ABCD".indexOf(q.answer);
      if (answerIndex >= 0) panel.querySelectorAll(".option")[answerIndex].classList.add("correct");
      if (!correct) btn.classList.add("wrong");
      explain.hidden = false;
      explain.className = "explain " + (correct ? "ok" : "no");
      explain.innerHTML = (correct ? "✅ 正确！" : `❌ 正确答案是 ${escapeHtml(q.answer)}`) +
        (q.explanation ? `<br>${escapeHtml(q.explanation)}` : "");
      store.add({
        type: "mcq", scenario: state.scenario.title, question: q.question, options: q.options,
        answer: q.answer, chosen: chosenLetter, correct, explanation: q.explanation, time: Date.now(),
      });
      if (!correct) {
        explain.innerHTML += '<br><button class="ghost-btn related-btn" id="related-btn">🎯 练同类题</button><div class="related-box"></div>';
        $("#related-btn").addEventListener("click", async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = "⏳ 生成同类题中…";
          const box = explain.querySelector(".related-box");
          try {
            const data = await api("/api/related", { question: { type: "mcq", question: q.question, options: q.options, answer: q.answer, chosen: chosenLetter, explanation: q.explanation } });
            btn.remove();
            renderRelatedPractice(box, data);
          } catch (err) {
            btn.disabled = false;
            btn.textContent = "🎯 练同类题";
            if (box) box.innerHTML = `<p class="muted">⚠️ ${escapeHtml(err.message)}</p>`;
          }
        });
      }
    });
  });
}

function renderFill(q, panel) {
  setStar("fill", { id: "fill:" + (q.sentence || ""), type: "fill", scenario: state.scenario ? state.scenario.title : "", sentence: q.sentence, answer: q.answer, explanation: q.explanation, time: Date.now() });
  const sentenceHtml = escapeHtml(q.sentence || "").replace(/___+/g, '<span class="blank">___</span>');
  panel.innerHTML = `
    <p class="quiz-sentence">${sentenceHtml}</p>
    ${q.hint ? `<p class="muted">💡 提示：${escapeHtml(q.hint)}</p>` : ""}
    <div class="fill-input-row">
      <input id="fill-answer" type="text" placeholder="填入你的答案" autocomplete="off" />
      <button id="fill-submit" class="primary-btn">提交</button>
    </div>
    <div class="explain" hidden></div>`;
  const explain = panel.querySelector(".explain");
  const input = panel.querySelector("#fill-answer");
  const submit = panel.querySelector("#fill-submit");
  const check = () => {
    if (state.quizAnswered) return;
    const val = input.value.trim().toLowerCase();
    if (!val) return;
    state.quizAnswered = true;
    const correct = val === String(q.answer).trim().toLowerCase();
    quizScore.t += 1;
    if (correct) quizScore.c += 1;
    updateQuizScore();
    explain.hidden = false;
    explain.className = "explain " + (correct ? "ok" : "no");
    explain.innerHTML = (correct ? "✅ 正确！" : `❌ 正确答案是 <span class="answer-show">${escapeHtml(q.answer)}</span>`) +
      (q.explanation ? `<br>${escapeHtml(q.explanation)}` : "");
    submit.disabled = true;
    input.disabled = true;
    store.add({
      type: "fill", scenario: state.scenario.title, sentence: q.sentence,
      answer: q.answer, userAnswer: input.value, correct, explanation: q.explanation, time: Date.now(),
    });
    if (!correct) {
      explain.innerHTML += '<br><button class="ghost-btn related-btn" id="related-btn">🎯 练同类题</button><div class="related-box"></div>';
      $("#related-btn").addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "⏳ 生成同类题中…";
        const box = explain.querySelector(".related-box");
        try {
          const data = await api("/api/related", { question: { type: "fill", sentence: q.sentence, answer: q.answer, userAnswer: input.value, explanation: q.explanation } });
          btn.remove();
          renderRelatedPractice(box, data);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "🎯 练同类题";
          if (box) box.innerHTML = `<p class="muted">⚠️ ${escapeHtml(err.message)}</p>`;
        }
      });
    }
  };
  submit.addEventListener("click", check);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") check(); });
}

$("#mcq-new-btn").addEventListener("click", () => loadQuiz("mcq"));
$("#fill-new-btn").addEventListener("click", () => loadQuiz("fill"));

// 做题计分（本次登录累计）
const quizScore = { c: 0, t: 0 };
function updateQuizScore() {
  const s = `答对 ${quizScore.c} / ${quizScore.t}`;
  const m = $("#mcq-score"); if (m) m.textContent = s;
  const f = $("#fill-score"); if (f) f.textContent = s;
}

// ---------------- 重点本（收藏） ----------------
const favStore = {
  key() { return "english-coach-fav-" + (state.user || "default"); },
  load() { try { return JSON.parse(localStorage.getItem(this.key())) || []; } catch (e) { return []; } },
  save(list) { localStorage.setItem(this.key(), JSON.stringify(list)); },
  has(id) { return this.load().some((f) => f.id === id); },
  add(rec) { const l = this.load(); if (!l.some((f) => f.id === rec.id)) { l.push(rec); this.save(l); } },
  remove(id) { this.save(this.load().filter((f) => f.id !== id)); },
};
const currentQuestion = { mcq: null, fill: null, match: null };

function setStar(panelKey, rec) {
  currentQuestion[panelKey] = rec;
  const btn = $("#fav-btn-" + panelKey);
  if (!btn) return;
  const on = rec && favStore.has(rec.id);
  btn.textContent = on ? "⭐" : "☆";
  btn.classList.toggle("on", !!on);
}

["mcq", "fill", "match"].forEach((k) => {
  $("#fav-btn-" + k).addEventListener("click", () => {
    const rec = currentQuestion[k];
    if (!rec) return;
    if (favStore.has(rec.id)) favStore.remove(rec.id);
    else favStore.add(rec);
    setStar(k, rec);
  });
});

// ---------------- 能力测试（前测 / 后测） ----------------
// 每个年级独立的 5 道标准化题（自我介绍 / 日常 / 经历 / 目标 / 观点），逐级变难
const TEST_QUESTIONS = {
  "小学一年级": [
    "What is your name?",
    "How old are you?",
    "What color do you like?",
    "What food do you like?",
    "Do you like your school? Say yes or no.",
  ],
  "小学二年级": [
    "What is your name and how old are you?",
    "What do you like to eat?",
    "What is your favorite animal? Why?",
    "What do you do after school?",
    "Do you like English? Say why.",
  ],
  "小学三年级": [
    "Please introduce yourself: your name, age, and your family.",
    "What do you usually do in the morning?",
    "Tell me about your favorite toy or pet.",
    "What do you want to be when you grow up?",
    "Which season do you like? Give one reason.",
  ],
  "小学四年级": [
    "Please introduce yourself: your name, age, and one thing you are good at.",
    "Describe what you do on a school day.",
    "Tell me about a happy day you remember.",
    "What do you want to do this weekend?",
    "Which subject do you like best? Give two reasons.",
  ],
  "小学五年级": [
    "Please introduce yourself and talk about one of your hobbies.",
    "Describe your daily routine from morning to night.",
    "Tell me about a fun experience with your friends.",
    "What is a small goal you want to reach? How will you do it?",
    "Do you like watching TV or reading books? Give your reasons.",
  ],
  "小学六年级": [
    "Please introduce yourself and talk about your hobby in detail.",
    "Describe your typical school day and your favorite part of it.",
    "Tell me about a memorable experience and how you felt.",
    "What is your goal for next year, and how will you achieve it?",
    "Do you think students should have homework? Give two reasons.",
  ],
  "初中一年级": [
    "Please introduce yourself and tell me about your hobbies.",
    "Describe your school day from morning to evening.",
    "Talk about a happy memory with your family or friends.",
    "What do you want to do in the future, and why?",
    "Do you like using smartphones? Give your reasons.",
  ],
  "初中二年级": [
    "Please introduce yourself, your hobbies, and one thing you are proud of.",
    "Describe a typical weekend and how you spend your free time.",
    "Talk about a time you learned something new. What happened?",
    "What is a goal for the next two years? How will you work toward it?",
    "Do you think students should help with housework? Give two reasons.",
  ],
  "初中三年级": [
    "Please introduce yourself and describe your personality and interests.",
    "Describe your study habits and how you prepare for exams.",
    "Talk about a challenge you faced and how you overcame it.",
    "What are your plans after junior high school? Explain why.",
    "Do you think it is important to learn a second language? Give reasons.",
  ],
  "高中一年级": [
    "Please introduce yourself and talk about one of your strengths.",
    "Describe a challenge you faced and how you dealt with it.",
    "Talk about a person who has influenced you and explain why.",
    "What is a goal you want to achieve, and how do you plan to reach it?",
    "Do you think technology helps people learn? Give your opinion and reasons.",
  ],
  "高中二年级": [
    "Please introduce yourself and discuss an interest that shapes who you are.",
    "Describe a time you worked with others to solve a problem.",
    "Talk about a book, movie, or event that changed your thinking.",
    "What kind of life do you hope to have in ten years? Why?",
    "Some people think competition is good; others think cooperation is better. What is your view?",
  ],
  "高中三年级": [
    "Please introduce yourself and describe the qualities you value most in yourself.",
    "Describe a moment of pressure or stress and how you managed it.",
    "Talk about an experience that made you grow as a person.",
    "What is your most important goal for the near future? How will you achieve it?",
    "Do you agree that hard work matters more than talent? Argue your position.",
  ],
  "大学一年级": [
    "Please introduce yourself and your major or field of interest.",
    "Describe a project or experience that changed the way you think.",
    "Discuss an important social issue and share your view on it.",
    "What are your long-term goals, and how do you plan to achieve them?",
    "Do you agree that artificial intelligence will change education? Explain.",
  ],
  "大学二年级": [
    "Please introduce yourself, your major, and how you chose it.",
    "Describe a team project and your role in its success or failure.",
    "Discuss a social or ethical issue that concerns you and why.",
    "What kind of career do you envision, and what steps will you take toward it?",
    "Some believe university education should focus on job skills; others on broad thinking. What is your view?",
  ],
  "大学三年级": [
    "Please introduce yourself and the direction you want to take professionally.",
    "Describe an academic or research experience and what you learned from it.",
    "Analyze a current issue from more than one point of view.",
    "What are your goals for the next five years? Explain your plan.",
    "To what extent do you agree that education is the key to social mobility? Defend your position.",
  ],
  "大学四年级": [
    "Please introduce yourself and reflect on your growth over the past four years.",
    "Describe your most significant achievement or project and its impact.",
    "Discuss a complex social problem and propose a possible solution.",
    "What are your immediate plans after graduation? Justify your choices.",
    "Do you agree that individuals can make a real difference in society? Argue with examples.",
  ],
  "成人水平1": [
    "Please introduce yourself, your work, and your interests.",
    "Describe a typical day or a recent memorable experience.",
    "Talk about a goal you are working toward and your plan.",
    "Give your opinion on a current social or technological issue.",
    "What does learning English mean to you personally or professionally?",
  ],
  "成人水平2": [
    "Please introduce yourself, your role at work, and what you enjoy about it.",
    "Describe how you usually organize your week and manage your time.",
    "Talk about a challenge at work you handled and what you learned.",
    "What skill are you currently trying to improve? Explain your plan.",
    "Do you think remote work is good or bad? Give your reasons.",
  ],
  "成人水平3": [
    "Please introduce yourself and describe your professional background in more detail.",
    "Describe a decision you made that had a meaningful impact on your life.",
    "Talk about a time you had to persuade or negotiate with someone.",
    "Where do you see yourself in five years, and what will you do to get there?",
    "Is it better to specialize deeply in one area or to have broad knowledge? Explain your view.",
  ],
  "成人水平4": [
    "Please introduce yourself and summarize your key strengths and achievements.",
    "Describe a complex problem you solved and the approach you took.",
    "Discuss a trend in your industry and its potential consequences.",
    "What are your long-term career goals? Outline a concrete plan to reach them.",
    "To what extent do you agree that technology improves the quality of work? Argue your position.",
  ],
  "成人水平5": [
    "Please introduce yourself and describe what you consider your core professional values.",
    "Describe a situation where you had to make a difficult trade-off and how you decided.",
    "Analyze a major issue in your field from multiple perspectives and give a recommendation.",
    "What legacy or impact do you hope to achieve in your career? Explain how.",
    "Do you believe that in an age of AI, human judgment remains essential at work? Defend your argument.",
  ],
};

// 按具体年级返回测试题；未命中时按学段兜底
function getTestQuestions(level) {
  if (level && TEST_QUESTIONS[level]) return TEST_QUESTIONS[level];
  if (level && level.startsWith("初中")) return TEST_QUESTIONS["初中一年级"];
  if (level && level.startsWith("高中")) return TEST_QUESTIONS["高中一年级"];
  if (level && level.startsWith("大学")) return TEST_QUESTIONS["大学一年级"];
  if (level && level.startsWith("成人")) return TEST_QUESTIONS["成人水平1"];
  return TEST_QUESTIONS["小学一年级"];
}
const testState = { active: false, idx: 0, answers: [] };
const testBody = $("#test-body");

function renderTest() {
  if (!testState.active) {
    testBody.innerHTML = `
      <p class="empty">📝 能力测试：共 5 道标准化题目（自我介绍 / 日常 / 经历 / 目标 / 观点），按你的年级逐级变难，评估你当前的英语水平。<br>建议做两次——「前测」在使用前、「后测」在使用一段时间后，对比看进步。</p>
      <button id="test-start" class="primary-btn">开始测试</button>`;
    $("#test-start").addEventListener("click", startTest);
    return;
  }
  const i = testState.idx;
  const qs = getTestQuestions(state.level);
  testBody.innerHTML = `
    <p class="quiz-question">第 ${i + 1} / ${qs.length} 题</p>
    <p class="test-prompt">${escapeHtml(qs[i])}</p>
    <textarea id="test-answer" rows="4" placeholder="用英语回答…"></textarea>
    <button id="test-next" class="primary-btn">${i === qs.length - 1 ? "提交评分" : "下一题"}</button>`;
  $("#test-next").addEventListener("click", nextTest);
  $("#test-answer").focus();
}

function startTest() {
  testState.active = true;
  testState.idx = 0;
  testState.answers = [];
  renderTest();
}

async function nextTest() {
  const ta = $("#test-answer");
  const val = ta.value.trim();
  if (!val) { ta.style.borderColor = "var(--danger)"; ta.focus(); return; }
  testState.answers.push(val);
  const qs = getTestQuestions(state.level);
  if (testState.idx < qs.length - 1) {
    testState.idx += 1;
    renderTest();
  } else {
    await submitTest();
  }
}

async function submitTest() {
  testBody.innerHTML = `<p class="empty">正在评分…</p>`;
  try {
    const data = await api("/api/test", { answers: testState.answers });
    renderTestResult(data);
    store.add({ type: "test", answers: testState.answers, scores: data.scores, overall: data.overall, band: data.band, comment: data.comment, time: Date.now() });
    testState.active = false;
  } catch (e) {
    testBody.innerHTML = `<p class="empty">⚠️ ${escapeHtml(e.message)}</p><button id="test-retry" class="primary-btn">重新开始</button>`;
    $("#test-retry").addEventListener("click", startTest);
  }
}

function renderTestResult(data) {
  const s = data.scores || {};
  const dims = [["task", "任务完成度"], ["grammar", "语法"], ["vocab", "词汇"], ["coherence", "连贯"]];
  testBody.innerHTML = `
    <div class="overall"><span class="num">${data.overall}</span><span class="band">${escapeHtml(data.band || "")}</span></div>
    <div class="score-grid">${dims.map(([k, l]) => {
      const v = s[k] !== undefined ? s[k] : 0;
      return `<div class="score-item"><div class="label">${l}</div><div class="value">${v}</div><div class="bar"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></div></div>`;
    }).join("")}</div>
    ${data.comment ? `<p class="comment">💬 ${escapeHtml(data.comment)}</p>` : ""}
    <button id="test-again" class="primary-btn">再测一次</button>`;
  $("#test-again").addEventListener("click", startTest);
}

// ---------------- 发音评测（Azure） ----------------
const PRON_SENTENCES = [
  "I like apples.",
  "This is my cat.",
  "Good morning, teacher.",
  "I am happy today.",
  "My name is Tom.",
];

// 每个年级独立的跟读素材，逐级变长变难
const PRON_MATERIAL = {
  "小学一年级": ["I like red.", "This is a cat.", "Good morning."],
  "小学二年级": ["I like red apples.", "This is my cat.", "Good morning, Miss White."],
  "小学三年级": ["I like red apples and bananas.", "This is my little cat.", "I go to school by bus."],
  "小学四年级": ["I like red apples and yellow bananas.", "This is my little cat, Mimi.", "I go to school by bus every day."],
  "小学五年级": ["I like red apples and yellow bananas very much.", "This is my little cat, Mimi. She is cute.", "I usually go to school by bus with my friend."],
  "小学六年级": ["I like red apples and yellow bananas because they are sweet.", "This is my little cat, Mimi. She is cute and friendly.", "I usually go to school by bus with my best friend."],
  "初中一年级": ["I usually go to school by bike every morning.", "My favorite subject is English because it is interesting.", "We often play basketball after school on Friday."],
  "初中二年级": ["I usually go to school by bike, but sometimes I walk with my friends.", "My favorite subject is English because it helps me learn about the world.", "We visited the science museum last weekend and learned many new things."],
  "初中三年级": ["Although I usually go to school by bike, I sometimes take the bus when it rains.", "My favorite subject is English because it helps me learn about different cultures around the world.", "We visited the science museum last weekend and learned many interesting things about space."],
  "高中一年级": ["To be, or not to be, that is the question.", "Life is like a box of chocolates; you never know what you're gonna get.", "May the Force be with you. Always."],
  "高中二年级": ["To be, or not to be, that is the question: whether 'tis nobler in the mind to suffer the slings and arrows of outrageous fortune.", "All the world's a stage, and all the men and women merely players; they have their exits and their entrances.", "It is not our abilities that show what we truly are; it is our choices that define who we become."],
  "高中三年级": ["To be, or not to be, that is the question: whether 'tis nobler in the mind to suffer the slings and arrows of outrageous fortune, or to take arms against a sea of troubles and by opposing end them.", "Life is like a box of chocolates; you never know what you're gonna get, but you keep moving forward no matter what challenges come your way.", "All the world's a stage, and all the men and women merely players; they have their exits and their entrances, and one man in his time plays many parts."],
  "大学一年级": ["Education is the most powerful weapon which you can use to change the world.", "The only limit to our realization of tomorrow will be our doubts of today.", "Success is not final, failure is not fatal: it is the courage to continue that counts."],
  "大学二年级": ["Education is the most powerful weapon which you can use to change the world. No matter how difficult the road ahead may be, perseverance and a curious mind will carry you through.", "The only limit to our realization of tomorrow will be our doubts of today. Let us move forward with strong and active faith.", "Success is not final, failure is not fatal: it is the courage to continue that counts. Great minds have purposes, while others merely have wishes."],
  "大学三年级": ["Education is the most powerful weapon which you can use to change the world. No matter how difficult the road ahead may be, perseverance and a curious mind will carry you through every challenge.", "The only limit to our realization of tomorrow will be our doubts of today. Let us move forward with strong and active faith, believing in what we can achieve together.", "Success is not final, failure is not fatal: it is the courage to continue that counts. Great minds have purposes, while others merely have wishes and dreams."],
  "大学四年级": ["Education is the most powerful weapon which you can use to change the world. No matter how difficult the road ahead may be, perseverance and a curious mind will carry you through every challenge that life presents.", "The only limit to our realization of tomorrow will be our doubts of today. Let us move forward with strong and active faith, believing in what we can achieve, for the future belongs to those who believe in the beauty of their dreams.", "Success is not final, failure is not fatal: it is the courage to continue that counts. Great minds have purposes, while others merely have wishes, and the difference between the two often determines the course of one's entire life."],
  "成人水平1": ["Hello, nice to meet you.", "I like coffee.", "Today is a sunny day."],
  "成人水平2": ["I enjoy reading books in my free time.", "Could you tell me the way to the station?", "We usually have dinner at seven in the evening."],
  "成人水平3": ["Learning a new language opens many doors to different cultures.", "I would like to discuss this topic with you in more detail.", "Regular exercise helps us stay healthy and full of energy."],
  "成人水平4": ["The presentation went smoothly thanks to thorough preparation and strong teamwork.", "We should take environmental issues seriously and act responsibly every day.", "Effective communication is essential in both personal and professional life."],
  "成人水平5": ["The negotiation reached a mutually beneficial agreement despite initial differences and considerable time pressure.", "Advancements in artificial intelligence are transforming the way we work, learn, and communicate across every industry.", "To achieve long-term success, one must balance ambition with patience and continuous self-reflection."],
};

function getPronSentences(level) {
  return PRON_MATERIAL[level] || PRON_SENTENCES;
}

function pronList() {
  return getPronSentences(state.level || "小学一年级");
}

function hasAzure() {
  return !!(state.personalAzureKey && state.personalAzureRegion);
}

let pronIdx = 0;
let pronCustom = null;
let recorder = null;
let pronRecording = false;
const pronSentence = $("#pron-sentence");
const pronRecordBtn = $("#pron-record");
const pronResult = $("#pron-result");

let lastPronLevel = "";

function pronLevelLabel(level) {
  return "年级：" + (level || "未选择") + "（素材逐级变长变难）";
}

function pronCriteriaLabel(level) {
  if (!level) return "评分标准：—";
  if (level === "小学一年级" || level === "小学二年级") return "评分：基础音素准确";
  if (level.startsWith("小学")) return "评分：发音准确 + 简单语调";
  if (level === "初中一年级" || level === "初中二年级") return "评分：准确 + 流利";
  if (level.startsWith("初中")) return "评分：准确 + 流利 + 连读";
  if (level === "高中一年级") return "评分：准确 + 流利 + 韵律（入门）";
  if (level.startsWith("高中")) return "评分：准确 + 流利 + 韵律 + 情感";
  if (level === "大学一年级" || level === "大学二年级") return "评分：准确 + 流利 + 韵律 + 长句";
  if (level.startsWith("大学")) return "评分：完整表达 + 韵律 + 语篇连贯";
  const n = level.replace("成人水平", "");
  if (n === "1") return "评分：基础音素准确";
  if (n === "2") return "评分：准确 + 流利";
  if (n === "3") return "评分：准确 + 流利 + 韵律（入门）";
  return "评分：准确 + 流利 + 韵律 + 语篇";
}

function renderPron() {
  if (lastPronLevel !== state.level) {
    lastPronLevel = state.level;
    pronIdx = 0;   // 换年级后回到第一句
  }
  if (pronCustom) {
    pronSentence.textContent = pronCustom;
    $("#pron-level").textContent = "跟读：来自对话的句子";
  } else {
    const list = pronList();
    if (pronIdx >= list.length) pronIdx = 0;
    pronSentence.textContent = list[pronIdx];
    $("#pron-level").textContent = pronLevelLabel(state.level) + " ｜ " + pronCriteriaLabel(state.level);
  }
  if (!pronResult.innerHTML) {
    pronResult.innerHTML = hasAzure()
      ? `<p class="muted">点「开始跟读」，照着上面的句子读出来，AI 会给你的发音逐词打分。</p>`
      : `<p class="muted">点「开始跟读」，读出来会自动识别文字并给出准确度/完整度评分与纠错（未填 Azure，按识别文字评分）。</p>`;
  }
}

function followRead(text) {
  pronCustom = text;
  switchToTab("pron");
}

$("#pron-next").addEventListener("click", () => {
  pronCustom = null;
  pronIdx = (pronIdx + 1) % pronList().length;
  pronSentence.textContent = pronList()[pronIdx];
  pronResult.innerHTML = "";
  $("#pron-level").textContent = pronLevelLabel(state.level) + " ｜ " + pronCriteriaLabel(state.level);
});

pronRecordBtn.addEventListener("click", togglePronRecord);

let pronSTT = null;   // { recognition, finish }：支持手动强制结束

// 无 Azure 的语音识别：返回最终识别文字；期间可用 stopPronSTT() 手动结束
function startPronSTT(onInterim) {
  return new Promise((resolve, reject) => {
    if (!SR) { reject(new Error("当前浏览器不支持语音输入，请用 Chrome 或 Safari（需联网）")); return; }
    let finalText = "";
    let lastText = "";   // 最近一次识别文字（含临时结果），手动停止时用它兜底
    let settled = false;
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      resumeMusicAfterSpeech();
      if (pronSTT && pronSTT.recognition === rec) pronSTT = null;
      if (err) reject(err); else resolve((finalText || lastText).trim());
    };
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t + " ";
        else interim += t;
      }
      lastText = finalText + interim;
      if (onInterim) onInterim(lastText);
    };
    rec.onend = () => finish();
    rec.onerror = (e) => finish(new Error(e.error === "not-allowed" ? "麦克风权限被拒绝" : "语音识别失败，请重试"));
    pronSTT = { recognition: rec, finish };
    try {
      rec.start();
      pauseMusicForSpeech();
    } catch (e) {
      finish(e);
    }
    setTimeout(() => finish(), 30000);   // 安全兜底：最多录 30 秒
  });
}

function stopPronSTT() {
  if (!pronSTT) return;
  const s = pronSTT;
  try { s.recognition.stop(); } catch (e) {}
  // 兜底：若浏览器没有触发 onend，700ms 后强制用已识别的文字结束
  setTimeout(() => { if (pronSTT === s) s.finish(); }, 700);
}

async function togglePronRecord() {
  if (hasAzure()) {
    // 有 Azure：逐音素精确评测（点第一次开始录音，点第二次结束并评分）
    if (recorder) {
      const wav = recorder.stop();
      recorder = null;
      resumeMusicAfterSpeech();
      pronRecordBtn.textContent = "🎙️ 开始跟读";
      pronRecordBtn.classList.remove("recording");
      await assessPron(wav);
      return;
    }
    try {
      recorder = await recordMic();
      pauseMusicForSpeech();
      pronRecordBtn.textContent = "🔴 停止并评分";
      pronRecordBtn.classList.add("recording");
    } catch (e) {
      pronResult.innerHTML = `<p class="muted">⚠️ 无法访问麦克风：${escapeHtml(e && e.message ? e.message : e)}</p>`;
    }
    return;
  }
  // 无 Azure：语音识别 + AI 评分（点第一次开始，点第二次结束并评分）
  if (pronRecording) {
    stopPronSTT();
    return;
  }
  pronRecording = true;
  pronRecordBtn.textContent = "🔴 停止并评分";
  pronRecordBtn.classList.add("recording");
  try {
    const txt = await startPronSTT((live) => {
      pronResult.innerHTML = `<p class="muted">正在听：${escapeHtml(live)}</p>`;
    });
    if (!txt) {
      pronResult.innerHTML = `<p class="muted">⚠️ 没听清，请靠近麦克风、声音大一点再试一次。</p>`;
    } else {
      await assessPronByText(txt);
    }
  } catch (e) {
    pronResult.innerHTML = `<p class="muted">⚠️ ${escapeHtml(e.message)}</p>`;
  } finally {
    pronRecording = false;
    pronRecordBtn.textContent = "🎙️ 开始跟读";
    pronRecordBtn.classList.remove("recording");
  }
}

function encodeWAV(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); ws(8, "WAVE");
  ws(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ws(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

function recordMic() {
  return navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    processor.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(ctx.destination);
    const sampleRate = ctx.sampleRate;
    return {
      stop() {
        source.disconnect();
        processor.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        const total = chunks.reduce((a, c) => a + c.length, 0);
        const merged = new Float32Array(total);
        let off = 0;
        chunks.forEach((c) => { merged.set(c, off); off += c.length; });
        ctx.close();
        return encodeWAV(merged, sampleRate);
      },
    };
  });
}

function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function assessPron(wavBlob) {
  pronResult.innerHTML = `<p class="muted">评分中…</p>`;
  try {
    const buf = await wavBlob.arrayBuffer();
    const data = await api("/api/pronounce", { referenceText: pronCustom || pronList()[pronIdx], audio: bufToB64(buf) });
    renderPronResult(data);
  } catch (e) {
    pronResult.innerHTML = `<p class="muted">⚠️ ${escapeHtml(e.message)}</p>`;
  }
}

function renderPronResult(data) {
  if (data.error) { pronResult.innerHTML = `<p class="muted">⚠️ ${escapeHtml(data.error)}</p>`; return; }
  const words = (data.words || []).map((w) => {
    const cls = w.score >= 80 ? "good" : (w.score >= 60 ? "mid" : "bad");
    const tip = `${w.word}：${w.score} 分${w.errorType && w.errorType !== "None" ? "（" + w.errorType + "）" : ""}`;
    return `<span class="pw ${cls}" title="${escapeHtml(tip)}">${escapeHtml(w.word)}</span>`;
  }).join(" ");
  const prosodyCard = data.prosody != null && data.prosody !== "" ? `<div class="stat-card"><div class="num">${data.prosody}</div><div class="label">韵律</div></div>` : "";
  pronResult.innerHTML = `
    <div class="pron-scores">
      <div class="stat-card"><div class="num">${data.pronScore}</div><div class="label">总分</div></div>
      <div class="stat-card"><div class="num">${data.accuracy}</div><div class="label">准确度</div></div>
      <div class="stat-card"><div class="num">${data.fluency}</div><div class="label">流利度</div></div>
      <div class="stat-card"><div class="num">${data.completeness}</div><div class="label">完整度</div></div>
      ${prosodyCard}
    </div>
    <p class="muted">逐词发音：<span class="pw good">绿=好</span> <span class="pw mid">黄=一般</span> <span class="pw bad">红=需练</span>（鼠标悬停看详情）</p>
    <div class="pron-words">${words}</div>`;
}

// 无 Azure 时的发音评分：语音识别文字 + AI 对比原文（评准确度/完整度）
async function assessPronByText(transcript) {
  pronResult.innerHTML = `<p class="muted">评分中…</p>`;
  const ref = pronCustom || pronList()[pronIdx];
  try {
    const data = await api("/api/exam_score", { taskType: "read", task: { text: ref }, answer: transcript });
    renderPronTextResult(ref, transcript, data);
  } catch (e) {
    pronResult.innerHTML = `<p class="muted">⚠️ ${escapeHtml(e.message)}</p>`;
  }
}

function renderPronTextResult(ref, transcript, data) {
  const dims = data.dimensions || {};
  const dimHtml = Object.keys(dims).length ? `<div class="score-grid">${Object.entries(dims).map(([l, v]) => `<div class="score-item"><div class="label">${escapeHtml(l)}</div><div class="value">${v}</div><div class="bar"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></div></div>`).join("")}</div>` : "";
  const errors = (data.errors || []).map((e) => `<li><span class="err-type">${escapeHtml(e.message || "")}</span>${e.suggestion ? `<br><span class="sugg">→ ${escapeHtml(e.suggestion)}</span>` : ""}</li>`).join("");
  pronResult.innerHTML = `
    <div class="overall"><span class="num">${data.score != null ? data.score : "—"}</span></div>
    ${dimHtml}
    ${data.comment ? `<p class="comment">💬 ${escapeHtml(data.comment)}</p>` : ""}
    ${errors ? `<ul class="error-list">${errors}</ul>` : ""}
    <p class="muted">原文：${escapeHtml(ref)}<br>你的朗读（识别）：${escapeHtml(transcript)}</p>`;
}

// ---------------- 连线题 ----------------
const matchArea = $("#match-area");
let matchType = "word_cn";
let matchPairs = [];
let matchLeft = [];
let matchRight = [];
let matchedLeft = {};
let matchedRight = {};
let selectedLeft = null;
let matchDone = 0;
let matchMistakes = 0;
let matchTitle = "";

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function matchPairMap() {
  const m = {};
  matchPairs.forEach((p) => { m[p.left] = p.right; });
  return m;
}

document.querySelectorAll(".match-type").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".match-type").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    matchType = btn.dataset.type;
    loadMatch();
  });
});

function saveUnfinishedMatch() {
  if (matchPairs.length && matchDone < matchPairs.length && matchMistakes > 0) {
    store.add({ type: "match", scenario: state.scenario ? state.scenario.title : "", matchType: matchType, title: matchTitle, pairs: matchPairs, correct: false, matchMistakes: matchMistakes, time: Date.now() });
  }
}

async function loadMatch() {
  saveUnfinishedMatch();   // 上一道没做完但有错配的，先记进错题本
  if (!state.scenario) {
    matchArea.innerHTML = '<p class="empty">请先在上方选择一个场景，题目会自动生成。</p>';
    return;
  }
  matchArea.innerHTML = '<p class="empty">出题中…</p>';
  try {
    const data = await api("/api/match", { type: matchType, scenario: state.scenario });
    if (data.error) throw new Error(data.error);
    matchPairs = data.pairs || [];
    matchTitle = data.title || "";
    setStar("match", { id: "match:" + (data.title || "") + JSON.stringify(matchPairs), type: "match", scenario: state.scenario.title, matchType: matchType, title: data.title, pairs: matchPairs, time: Date.now() });
    matchLeft = shuffle(matchPairs.map((p) => p.left));
    matchRight = shuffle(matchPairs.map((p) => p.right));
    matchedLeft = {}; matchedRight = {}; selectedLeft = null; matchDone = 0; matchMistakes = 0;
    updateMatchScore();
    renderMatch(data.title || "");
  } catch (e) {
    matchArea.innerHTML = `<p class="empty">⚠️ ${escapeHtml(e.message)}</p>`;
  }
}

function updateMatchScore() {
  $("#match-score").textContent = `已配对 ${matchDone} / ${matchPairs.length}`;
}

function renderMatch(title) {
  const pm = matchPairMap();
  matchArea.innerHTML = `
    ${title ? `<p class="muted">${escapeHtml(title)}</p>` : ""}
    <div class="match-cols">
      <div class="match-col">${matchLeft.map((l) => `<button class="match-item left${matchedLeft[l] ? " done" : ""}" ${matchedLeft[l] ? "disabled" : ""}>${escapeHtml(l)}</button>`).join("")}</div>
      <div class="match-col">${matchRight.map((r) => `<button class="match-item right${matchedRight[r] ? " done" : ""}" ${matchedRight[r] ? "disabled" : ""}>${escapeHtml(r)}</button>`).join("")}</div>
    </div>`;

  matchArea.querySelectorAll(".match-item.left:not(.done)").forEach((btn) => {
    btn.addEventListener("click", () => {
      matchArea.querySelectorAll(".match-item.left.selected").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      selectedLeft = btn.textContent;
    });
  });

  matchArea.querySelectorAll(".match-item.right:not(.done)").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = btn.textContent;
      if (!selectedLeft) return;
      const l = selectedLeft;
      if (pm[l] === r) {
        matchedLeft[l] = true;
        matchedRight[r] = true;
        selectedLeft = null;
        matchDone += 1;
        updateMatchScore();
        renderMatch(title);
        if (matchDone === matchPairs.length) {
          store.add({ type: "match", scenario: state.scenario.title, matchType: matchType, title: title, pairs: matchPairs, correct: matchMistakes === 0, matchMistakes: matchMistakes, time: Date.now() });
          matchArea.innerHTML += '<p class="explain ok">🎉 全部配对正确！</p>';
        }
      } else {
        btn.classList.add("wrong");
        matchMistakes += 1;
        matchArea.querySelectorAll(".match-item.left.selected").forEach((b) => b.classList.remove("selected"));
        selectedLeft = null;
        setTimeout(() => btn.classList.remove("wrong"), 500);
      }
    });
  });
}

$("#match-new").addEventListener("click", loadMatch);

// ---------------- 听说模拟（中考听说考试） ----------------
const EXAM_TASK_LABELS = { read: "朗读短文", listenAnswer: "听后回答", situational: "情景问答", composition: "口头作文" };
const EXAM_ORDER = ["read", "listenAnswer", "situational", "composition"];
const examState = { active: false, tasks: null, idx: 0, results: [] };
const examBody = $("#exam-body");

// 通用录音转文字（Promise 版，15 秒超时；没听清返回空串）
function recordSpeech() {
  return new Promise((resolve, reject) => {
    if (!SR) { reject(new Error("当前浏览器不支持语音输入，请用 Chrome 或 Safari（需联网）")); return; }
    let done = false;
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    const finish = (fn) => { if (!done) { done = true; resumeMusicAfterSpeech(); fn(); } };
    rec.onresult = (e) => finish(() => resolve((e.results[0][0].transcript || "").trim()));
    rec.onerror = (e) => finish(() => reject(new Error(e.error === "not-allowed" ? "麦克风权限被拒绝" : "语音识别失败，请重试")));
    rec.onend = () => finish(() => resolve(""));
    setTimeout(() => finish(() => resolve("")), 15000);
    try { rec.start(); pauseMusicForSpeech(); } catch (e) { reject(e); }
  });
}

function renderExam() {
  if (!examState.active) {
    examBody.innerHTML = `
      <p class="quiz-question">🎧 听说模拟（人机对话）</p>
      <p class="muted">模拟中考英语听说考试完整流程：<b>朗读短文 → 听后回答 → 情景问答 → 口头作文</b>，共 4 题，逐题录音作答、按题型评分，最后给出薄弱题型诊断。</p>
      <button id="exam-start" class="primary-btn">开始模拟</button>`;
    $("#exam-start").addEventListener("click", startExam);
    return;
  }
  renderExamTask();
}

async function startExam() {
  examBody.innerHTML = '<p class="empty">正在生成试卷…</p>';
  try {
    const data = await api("/api/exam", {});
    if (data.error) throw new Error(data.error);
    examState.tasks = data;
    examState.idx = 0;
    examState.results = [];
    examState.active = true;
    renderExamTask();
  } catch (e) {
    examBody.innerHTML = `<p class="empty">⚠️ ${escapeHtml(e.message)}</p><button id="exam-retry" class="primary-btn">重新开始</button>`;
    $("#exam-retry").addEventListener("click", startExam);
  }
}

function renderExamTask() {
  const i = examState.idx;
  const key = EXAM_ORDER[i];
  const t = examState.tasks;
  let content = "";
  if (key === "read") {
    content = `<p class="muted">请朗读下面的短文（读准、读完整）</p><p class="exam-passage">${escapeHtml(t.read)}</p>`;
  } else if (key === "listenAnswer") {
    content = `<p class="muted">先听问题，再用英语回答</p>
      <button id="exam-play" class="ghost-btn">🔊 播放问题</button>
      <p class="exam-passage" id="exam-qtext" hidden>${escapeHtml(t.listenAnswer.question)}</p>`;
  } else if (key === "situational") {
    content = `<p class="muted">看情景，用英语得体回应</p><p class="exam-passage">${escapeHtml(t.situational.situation)}</p>`;
  } else {
    content = `<p class="muted">围绕话题说 3-5 句</p><p class="exam-passage">${escapeHtml(t.composition.topic)}</p>
      <p class="muted">${escapeHtml((t.composition.guide || "").replace(/[;；]/g, "<br>").replace(/\n/g, "<br>"))}</p>`;
  }
  examBody.innerHTML = `
    <p class="quiz-question">第 ${i + 1} / ${EXAM_ORDER.length} 题 · ${EXAM_TASK_LABELS[key]}</p>
    ${content}
    <div class="exam-actions"><button id="exam-record" class="primary-btn">🎙️ 开始作答</button></div>
    <textarea id="exam-answer" class="exam-transcript" rows="3" placeholder="录音会转成文字显示在这里，可手动修改"></textarea>
    <div class="exam-actions"><button id="exam-submit" class="primary-btn">提交评分</button></div>`;
  wireExamTask(key, t[key]);
}

function wireExamTask(key, task) {
  const recBtn = $("#exam-record");
  const ta = $("#exam-answer");
  let recording = false;
  recBtn.addEventListener("click", async () => {
    if (recording) return;
    recording = true;
    recBtn.textContent = "🔴 正在听，请说英语…";
    recBtn.disabled = true;
    try {
      const txt = await recordSpeech();
      if (txt) ta.value = (ta.value ? ta.value + " " : "") + txt;
      else ta.placeholder = "没听清，请再试一次或直接打字…";
    } catch (e) {
      ta.value = "";
      ta.placeholder = e.message;
    } finally {
      recording = false;
      recBtn.textContent = "🎙️ 再次录音";
      recBtn.disabled = false;
    }
  });
  if (key === "listenAnswer") {
    const play = $("#exam-play");
    const qt = $("#exam-qtext");
    play.addEventListener("click", () => { speak(task.question); qt.hidden = false; });
  }
  $("#exam-submit").addEventListener("click", () => submitExamTask(key, task, ta));
}

async function submitExamTask(key, task, ta) {
  const answer = ta.value.trim();
  if (!answer) { ta.style.borderColor = "var(--danger)"; ta.focus(); return; }
  examBody.innerHTML = '<p class="empty">评分中…</p>';
  try {
    const data = await api("/api/exam_score", { taskType: key, task, answer });
    examState.results.push({ type: key, answer, score: data.score, dimensions: data.dimensions, comment: data.comment, errors: data.errors, weakPoints: data.weakPoints });
    renderExamTaskResult(key, data);
  } catch (e) {
    examBody.innerHTML = `<p class="empty">⚠️ ${escapeHtml(e.message)}</p><button id="exam-back" class="primary-btn">返回重答</button>`;
    $("#exam-back").addEventListener("click", renderExamTask);
  }
}

function renderExamTaskResult(key, data) {
  const dims = data.dimensions || {};
  const dimHtml = Object.keys(dims).length ? `<div class="score-grid">${Object.entries(dims).map(([l, v]) => `<div class="score-item"><div class="label">${escapeHtml(l)}</div><div class="value">${v}</div><div class="bar"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></div></div>`).join("")}</div>` : "";
  const errors = (data.errors || []).map((e) => `<li><span class="err-type">${escapeHtml(e.message || "")}</span>${e.suggestion ? `<br><span class="sugg">→ ${escapeHtml(e.suggestion)}</span>` : ""}</li>`).join("");
  const last = examState.idx === EXAM_ORDER.length - 1;
  examBody.innerHTML = `
    <p class="quiz-question">${EXAM_TASK_LABELS[key]} · 得分</p>
    <div class="overall"><span class="num">${data.score != null ? data.score : "—"}</span></div>
    ${dimHtml}
    ${data.comment ? `<p class="comment">💬 ${escapeHtml(data.comment)}</p>` : ""}
    ${errors ? `<ul class="error-list">${errors}</ul>` : ""}
    <button id="exam-next" class="primary-btn">${last ? "查看诊断报告" : "下一题"}</button>`;
  $("#exam-next").addEventListener("click", () => {
    if (last) renderExamReport();
    else { examState.idx += 1; renderExamTask(); }
  });
}

function renderExamReport() {
  const rs = examState.results;
  const avg = Math.round(rs.reduce((a, r) => a + (r.score || 0), 0) / rs.length);
  const min = rs.reduce((a, r) => (r.score || 0) < (a.score || 0) ? r : a, rs[0]);
  examBody.innerHTML = `
    <p class="quiz-question">🎧 模拟报告</p>
    <div class="overall"><span class="num">${avg}</span><span class="band">综合</span></div>
    <p class="muted">${rs.map((r) => `${EXAM_TASK_LABELS[r.type] || r.type}：${r.score}分`).join("　·　")}</p>
    <p class="comment">📉 最薄弱题型：<b>${EXAM_TASK_LABELS[min.type] || min.type}</b>（${min.score}分）</p>
    <div class="exam-actions">
      <button id="exam-targeted" class="primary-btn">🎯 去专项突破</button>
      <button id="exam-again" class="ghost-btn">再测一次</button>
    </div>`;
  store.add({ type: "exam", tasks: examState.tasks, results: rs, overall: avg, time: Date.now() });
  examState.active = false;
  $("#exam-targeted").addEventListener("click", () => switchToTab("targeted"));
  $("#exam-again").addEventListener("click", startExam);
}

// ---------------- 专项突破（薄弱知识点自适应） ----------------
const targetedState = { points: null, point: null, lesson: null, idx: 0, correct: 0, total: 0 };
const targetedBody = $("#targeted-body");

function resetTargeted() {
  targetedState.points = null;
  targetedState.point = null;
  targetedState.lesson = null;
  targetedState.idx = 0;
  targetedState.correct = 0;
  targetedState.total = 0;
}

// 做错题后：在原页面内联展示"同类题"训练（不跳转、不自主选择，直接练该知识点）
function renderRelatedPractice(container, data) {
  const ex = Array.isArray(data.exercises) ? data.exercises : [];
  if (!ex.length) {
    container.innerHTML = '<p class="muted">⚠️ 没有生成出同类题，请重试。</p>';
    return;
  }
  const point = data.point || "相关知识点";
  const explanation = data.explanation || "";
  let idx = 0;
  let correct = 0;
  function renderQ() {
    if (idx >= ex.length) {
      container.innerHTML = `<div class="explain ${correct === ex.length ? "ok" : "no"}">🎉 同类题完成：答对 ${correct} / ${ex.length}</div>`;
      return;
    }
    const q = ex[idx];
    container.innerHTML = `
      <div class="related-head">🎯 练同类：${escapeHtml(point)}（${idx + 1}/${ex.length}）</div>
      <div class="targeted-explanation">${escapeHtml(explanation).replace(/\n/g, "<br>")}</div>
      ${lessonQuestionHTML(q)}
      <div class="related-fb"></div>`;
    wireRelatedQ(container, q, () => { idx += 1; renderQ(); }, () => { correct += 1; });
  }
  renderQ();
}

function wireRelatedQ(container, q, next, onCorrect) {
  const fb = container.querySelector(".related-fb");
  const show = (ok, ans) => {
    fb.innerHTML = `<div class="explain ${ok ? "ok" : "no"}">${ok ? "✅ 正确！" : "❌ 正确答案：" + escapeHtml(ans)}${q.explanation ? `<br>${escapeHtml(q.explanation)}` : ""}</div>
      <button class="primary-btn rel-next">下一题</button>`;
    fb.querySelector(".rel-next").addEventListener("click", next);
  };
  if (q.type === "fill") {
    const input = container.querySelector("#lesson-input");
    container.querySelector("#lesson-submit").addEventListener("click", () => {
      const v = input.value.trim().toLowerCase();
      if (!v) return;
      const ok = v === String(q.answer).trim().toLowerCase();
      if (ok) onCorrect();
      show(ok, q.answer);
    });
  } else {
    container.querySelectorAll(".option").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.locked) return;
        const letter = "ABCD"[Number(btn.dataset.i)];
        const ok = letter === q.answer;
        if (ok) onCorrect();
        container.querySelectorAll(".option").forEach((b) => {
          b.dataset.locked = "1";
          if ("ABCD"[Number(b.dataset.i)] === q.answer) b.classList.add("correct");
        });
        if (!ok) btn.classList.add("wrong");
        show(ok, q.answer);
      });
    });
  }
}

function buildDiagnosisData() {
  const list = store.load().filter((r) => (r.user || "") === (state.user || ""));
  const recent = list.slice(-30);
  const wrongQ = recent.filter((r) => (r.type === "mcq" || r.type === "fill") && r.correct === false)
    .map((r) => ({ type: r.type, question: r.question || r.sentence, answer: r.answer, chosen: r.chosen || r.userAnswer, explanation: r.explanation }));
  const chatErrs = recent.filter((r) => r.type === "chat")
    .flatMap((r) => (r.feedback && r.feedback.errors) || [])
    .map((e) => ({ type: e.type, message: e.message, suggestion: e.suggestion }));
  const matchErr = recent.filter((r) => r.type === "match" && r.correct === false).length;
  const exams = recent.filter((r) => r.type === "exam").map((r) => ({ overall: r.overall, results: (r.results || []).map((x) => ({ type: x.type, score: x.score, weakPoints: x.weakPoints })) }));
  return { level: state.level, wrongQuizzes: wrongQ, chatErrors: chatErrs, matchErrors: matchErr, exams: exams };
}

function renderTargeted() {
  if (targetedState.lesson) { renderLesson(); return; }
  if (targetedState.points) { renderPoints(); return; }
  diagnose();
}

async function diagnose() {
  const hasData = store.load().some((r) => (r.user || "") === (state.user || ""));
  if (!hasData) {
    targetedBody.innerHTML = '<p class="empty">📭 还没有练习记录，诊断需要数据支撑。先去「🎧 听说模拟」做一轮、或做几道题，再来诊断吧。</p>';
    return;
  }
  targetedBody.innerHTML = '<p class="empty">🔍 正在分析你的薄弱点…</p>';
  try {
    const data = await api("/api/diagnose", { data: buildDiagnosisData() });
    targetedState.points = (data.points || []).slice(0, 5);
    renderPoints();
  } catch (e) {
    const hint = /诊断失败|评分失败|生成失败|解析失败/.test(e.message) ? "（模型输出解析异常，可重试一次）" : "";
    targetedBody.innerHTML = `<p class="empty">⚠️ ${escapeHtml(e.message)}${hint}</p><button id="targeted-retry" class="primary-btn">重新诊断</button>`;
    $("#targeted-retry").addEventListener("click", () => { targetedState.points = null; diagnose(); });
  }
}

function renderPoints() {
  const pts = targetedState.points;
  if (!pts.length) {
    targetedBody.innerHTML = '<p class="empty">🎉 还没发现明显薄弱点，先去练一轮听说模拟或做几道题吧。</p>';
    return;
  }
  targetedBody.innerHTML = `
    <p class="quiz-question">🎯 你的薄弱点（按优先级）</p>
    <p class="muted">点一个开始专项突破</p>
    <div class="point-list">${pts.map((p, i) => `
      <button class="point-item" data-i="${i}">
        <span class="pi-rank">${i + 1}</span>
        <span class="pi-body"><b>${escapeHtml(p.name)}</b><br><span class="muted">${escapeHtml(p.reason || "")}</span>${p.example ? `<br><span class="muted">${escapeHtml(p.example)}</span>` : ""}</span>
      </button>`).join("")}
    </div>
    <button id="targeted-rediagnose" class="ghost-btn">🔄 重新诊断</button>`;
  targetedBody.querySelectorAll(".point-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      targetedState.point = targetedState.points[Number(btn.dataset.i)];
      loadLesson();
    });
  });
  $("#targeted-rediagnose").addEventListener("click", () => { targetedState.points = null; diagnose(); });
}

async function loadLesson() {
  targetedBody.innerHTML = '<p class="empty">正在生成专项练习…</p>';
  try {
    const data = await api("/api/targeted", { point: targetedState.point.name });
    targetedState.lesson = data;
    targetedState.idx = 0;
    targetedState.correct = 0;
    targetedState.total = (data.exercises || []).length;
    renderLesson();
  } catch (e) {
    targetedBody.innerHTML = `<p class="empty">⚠️ ${escapeHtml(e.message)}</p><button id="targeted-back" class="primary-btn">返回</button>`;
    $("#targeted-back").addEventListener("click", () => { targetedState.lesson = null; renderPoints(); });
  }
}

function lessonQuestionHTML(q) {
  if (q.type === "fill") {
    return `<p class="quiz-sentence">${escapeHtml((q.sentence || "").replace(/___+/g, "<span class='blank'>___</span>"))}</p>
      <div class="fill-input-row"><input id="lesson-input" placeholder="答案"><button id="lesson-submit" class="primary-btn">提交</button></div>`;
  }
  return `<p class="quiz-question">${escapeHtml(q.question || "")}</p>
    <div class="option-list">${(q.options || []).map((o, i) => `<button class="option" data-i="${i}">${escapeHtml(o)}</button>`).join("")}</div>`;
}

function renderLesson() {
  const ex = targetedState.lesson.exercises || [];
  if (targetedState.idx >= ex.length) { renderLessonDone(); return; }
  const q = ex[targetedState.idx];
  targetedBody.innerHTML = `
    <p class="quiz-question">专项突破：${escapeHtml(targetedState.point.name)}</p>
    <div class="targeted-explanation">${escapeHtml(targetedState.lesson.explanation || "").replace(/\n/g, "<br>")}</div>
    <p class="muted">练习 ${targetedState.idx + 1} / ${ex.length}</p>
    ${lessonQuestionHTML(q)}
    <div id="lesson-fb"></div>`;
  wireLessonQuestion(q);
}

function wireLessonQuestion(q) {
  const fb = $("#lesson-fb");
  const next = () => {
    if (targetedState.idx >= (targetedState.lesson.exercises || []).length - 1) renderLessonDone();
    else { targetedState.idx += 1; renderLesson(); }
  };
  const show = (ok, correctAnswer) => {
    fb.innerHTML = `<div class="explain ${ok ? "ok" : "no"}">${ok ? "✅ 正确！" : "❌ 正确答案：" + escapeHtml(correctAnswer)}${q.explanation ? `<br>${escapeHtml(q.explanation)}` : ""}</div>
      <div class="exam-actions"><button id="lesson-next" class="primary-btn">${targetedState.idx >= targetedState.lesson.exercises.length - 1 ? "完成" : "下一题"}</button></div>`;
    $("#lesson-next").addEventListener("click", next);
  };
  if (q.type === "fill") {
    const input = $("#lesson-input");
    $("#lesson-submit").addEventListener("click", () => {
      const v = input.value.trim().toLowerCase();
      if (!v) return;
      const ok = v === String(q.answer).trim().toLowerCase();
      if (ok) targetedState.correct += 1;
      else store.add({ type: "fill", scenario: "专项突破·" + targetedState.point.name, sentence: q.sentence, answer: q.answer, userAnswer: v, correct: false, explanation: q.explanation, time: Date.now() });
      show(ok, q.answer);
    });
  } else {
    document.querySelectorAll(".option").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.locked) return;
        const letter = "ABCD"[Number(btn.dataset.i)];
        const ok = letter === q.answer;
        if (ok) targetedState.correct += 1;
        else store.add({ type: "mcq", scenario: "专项突破·" + targetedState.point.name, question: q.question, options: q.options, answer: q.answer, chosen: letter, correct: false, explanation: q.explanation, time: Date.now() });
        document.querySelectorAll(".option").forEach((b) => {
          b.dataset.locked = "1";
          if ("ABCD"[Number(b.dataset.i)] === q.answer) b.classList.add("correct");
        });
        if (!ok) btn.classList.add("wrong");
        show(ok, q.answer);
      });
    });
  }
}

function renderLessonDone() {
  const c = targetedState.correct;
  const total = targetedState.total;
  targetedBody.innerHTML = `
    <p class="quiz-question">🎉 专项完成</p>
    <div class="overall"><span class="num">${c} / ${total}</span></div>
    <p class="muted">${c === total ? "全部掌握，太棒了！" : "再看一遍讲解，重做错题，直到全对。"}</p>
    <div class="exam-actions">
      <button id="lesson-redo" class="primary-btn">🔄 再练一遍</button>
      <button id="lesson-back" class="ghost-btn">回到薄弱点</button>
    </div>`;
  $("#lesson-redo").addEventListener("click", () => { targetedState.idx = 0; targetedState.correct = 0; renderLesson(); });
  $("#lesson-back").addEventListener("click", () => { targetedState.lesson = null; if (targetedState.points) renderPoints(); else diagnose(); });
}

// ---------------- 本地存储 / 报告 ----------------
const STORE_KEY = "english-coach-report-v2";
const store = {
  load() { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch (e) { return []; } },
  save(list) { localStorage.setItem(STORE_KEY, JSON.stringify(list)); },
  add(record) { const l = this.load(); record.user = state.user || ""; record.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); l.push(record); this.save(l); },
  markReviewed(id) { const l = this.load(); const r = l.find((x) => x.id === id); if (r) { r.reviewed = true; this.save(l); } },
  clear() { this.save(this.load().filter((r) => (r.user || "") !== (state.user || ""))); },
};

function bandFromScore(v) {
  return v >= 90 ? "C1" : v >= 80 ? "B2" : v >= 70 ? "B1" : v >= 55 ? "A2" : "A1";
}

// 分数趋势折线图（SVG，零外部依赖，离线可用）
function lineChartSVG(scores) {
  const W = 600, H = 220;
  const padL = 36, padR = 16, padT = 18, padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const n = scores.length;
  const x = (i) => padL + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v) => padT + innerH - (v / 100) * innerH;

  let grid = "";
  [0, 25, 50, 75, 100].forEach((v) => {
    grid += `<line x1="${padL}" y1="${y(v)}" x2="${W - padR}" y2="${y(v)}" stroke="#e5e7eb" stroke-width="1"/>`;
    grid += `<text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="#9ca3af">${v}</text>`;
  });

  const pts = scores.map((v, i) => [x(i), y(v)]);
  const poly = pts.map((p) => p.join(",")).join(" ");
  const circles = pts.map((p, i) =>
    `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="#4f46e5"><title>第 ${i + 1} 次：${scores[i]} 分</title></circle>`
  ).join("");

  const xlabelIdx = n === 1 ? [0] : n === 2 ? [0, 1] : [0, Math.floor((n - 1) / 2), n - 1];
  const xlabels = xlabelIdx.map((i) =>
    `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#9ca3af">${i + 1}</text>`
  ).join("");

  const last = pts[n - 1];
  const lastLabel = `<text x="${last[0]}" y="${last[1] - 9}" text-anchor="middle" font-size="11" font-weight="700" fill="#1f2430">${scores[n - 1]}</text>`;

  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="对话分数趋势折线图">${grid}<polyline points="${poly}" fill="none" stroke="#4f46e5" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${circles}${xlabels}${lastLabel}</svg>`;
}

// ---------------- 详情弹窗 ----------------
const modalOverlay = $("#modal-overlay");
function openModal(title, html) {
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = html;
  modalOverlay.hidden = false;
}
function closeModal() { modalOverlay.hidden = true; }
$("#modal-close").addEventListener("click", closeModal);
modalOverlay.addEventListener("click", (e) => { if (e.target === modalOverlay) closeModal(); });

function questionDetailHTML(r) {
  const head = `<p class="muted">${escapeHtml(r.scenario || "")}${r.time ? " · " + new Date(r.time).toLocaleString("zh-CN") : ""}</p>`;
  if (r.type === "mcq") {
    const opts = (r.options || []).map((o, i) => {
      const letter = "ABCD"[i];
      const cls = letter === r.answer ? "ok" : (r.chosen && letter === r.chosen ? "no" : "");
      return `<div class="opt-line${cls ? " " + cls : ""}">${letter}. ${escapeHtml(o)}</div>`;
    }).join("");
    return head + `<p class="mq">${escapeHtml(r.question || "")}</p>` + opts +
      `<p class="sugg">✅ 正确答案：${escapeHtml(r.answer || "")}${r.chosen ? `　·　你的答案：${escapeHtml(r.chosen)}` : ""}</p>` +
      (r.explanation ? `<p class="muted">💡 ${escapeHtml(r.explanation)}</p>` : "");
  }
  if (r.type === "fill") {
    return head + `<p class="mq">${escapeHtml((r.sentence || "").replace(/___+/g, "＿＿"))}</p>` +
      `<p class="sugg">✅ 正确答案：${escapeHtml(r.answer || "")}${r.userAnswer ? `　·　你的答案：${escapeHtml(r.userAnswer)}` : ""}</p>` +
      (r.explanation ? `<p class="muted">💡 ${escapeHtml(r.explanation)}</p>` : "");
  }
  if (r.type === "match") {
    const pairs = (r.pairs || []).map((p) => `<div class="opt-line">${escapeHtml(p.left)} ↔ ${escapeHtml(p.right)}</div>`).join("");
    return head + `<p class="mq">${escapeHtml(r.title || "连线题")}</p>` + pairs;
  }
  return head;
}

function recordSummaryHTML(r) {
  const t = new Date(r.time).toLocaleString("zh-CN");
  if (r.type === "chat") return `<span class="tag">对话</span>${escapeHtml(r.scenario)} · ${t} · ${r.feedback && r.feedback.overall != null ? r.feedback.overall + "分" : "—"}`;
  if (r.type === "mcq") return `<span class="tag">选择</span>${escapeHtml(r.scenario)} · ${t} · ${r.correct ? "✅" : "❌"}`;
  if (r.type === "fill") return `<span class="tag">填空</span>${escapeHtml(r.scenario)} · ${t} · ${r.correct ? "✅" : "❌"}`;
  if (r.type === "match") return `<span class="tag">连线</span>${escapeHtml(r.scenario)} · ${t} · ${r.correct ? "✅" : "❌"}`;
  if (r.type === "test") return `<span class="tag">能力测试</span>${t} · ${r.overall}分（${r.band}）`;
  if (r.type === "exam") return `<span class="tag">听说模拟</span>${t} · ${r.overall}分`;
  return "";
}

function recordDetailHTML(r) {
  if (r.type === "chat") {
    return `<p class="muted">${escapeHtml(r.scenario)} · ${new Date(r.time).toLocaleString("zh-CN")}</p>
      <p class="mq">你：${escapeHtml(r.userText || "")}</p>
      <p class="ai-text">AI：${escapeHtml(r.aiText || "")}</p>
      ${r.feedback && r.feedback.comment ? `<p class="muted">💬 ${escapeHtml(r.feedback.comment)}</p>` : ""}`;
  }
  if (r.type === "test") {
    const s = r.scores || {};
    const dims = [["task", "任务"], ["grammar", "语法"], ["vocab", "词汇"], ["coherence", "连贯"]];
    return `<p class="muted">${new Date(r.time).toLocaleString("zh-CN")}</p>
      <p class="mq">综合 ${r.overall} 分（${r.band}）</p>
      <p class="muted">${dims.map(([k, l]) => `${l} ${s[k] != null ? s[k] : "—"}`).join("　·　")}</p>
      ${r.comment ? `<p class="muted">💬 ${escapeHtml(r.comment)}</p>` : ""}`;
  }
  if (r.type === "exam") {
    const rows = (r.results || []).map((x) => `<div class="opt-line">${escapeHtml(EXAM_TASK_LABELS[x.type] || x.type)}：${x.score}分</div>`).join("");
    return `<p class="muted">${new Date(r.time).toLocaleString("zh-CN")}</p>
      <p class="mq">综合 ${r.overall} 分</p>${rows}`;
  }
  return questionDetailHTML(r);
}

function updateBookCounts() {
  const list = store.load().filter((r) => (r.user || "") === (state.user || ""));
  const wrongCount = list.filter((r) => (r.type === "mcq" || r.type === "fill" || r.type === "match") && r.correct === false && !r.reviewed).length;
  const favCount = favStore.load().length;
  const wc = document.querySelector("#book-wrong .book-count");
  if (wc) wc.textContent = wrongCount + " 道";
  const fc = document.querySelector("#book-fav .book-count");
  if (fc) fc.textContent = favCount + " 道";
}

function wrongItemHTML(r) {
  if (r.type === "mcq") {
    const opts = (r.options || []).map((o, i) => `<button class="redo-opt" data-letter="${"ABCD"[i]}">${escapeHtml(o)}</button>`).join("");
    return `<div class="modal-item" data-id="${r.id}">
      <p class="mq">${escapeHtml(r.question || "")}</p>
      <div class="redo-opts">${opts}</div>
      <div class="redo-fb"></div>
      <div class="related-box"></div>
    </div>`;
  }
  if (r.type === "fill") {
    return `<div class="modal-item" data-id="${r.id}">
      <p class="mq">${escapeHtml((r.sentence || "").replace(/___+/g, "＿＿"))}</p>
      <div class="fill-input-row"><input class="redo-input" placeholder="填入答案"><button class="redo-submit primary-btn">提交</button></div>
      <div class="redo-fb"></div>
      <div class="related-box"></div>
    </div>`;
  }
  const pairs = (r.pairs || []).map((p) => `<div class="opt-line">${escapeHtml(p.left)} ↔ ${escapeHtml(p.right)}</div>`).join("");
  return `<div class="modal-item" data-id="${r.id}">
    <p class="mq">${escapeHtml(r.title || "连线题")}</p>${pairs}
    <button class="redo-done primary-btn">✅ 已掌握，移除</button>
    <div class="redo-fb"></div>
  </div>`;
}

function currentWrongs() {
  const list = store.load().filter((r) => (r.user || "") === (state.user || ""));
  return list.filter((r) => (r.type === "mcq" || r.type === "fill" || r.type === "match") && r.correct === false && !r.reviewed);
}

// 一次只显示一道错题，做对自动移除并进入下一题，做错保留并点「下一题」继续
function showWrongAt(i) {
  const wrongs = currentWrongs();
  if (!wrongs.length) {
    openModal("错题本", '<p class="muted">🎉 错题都清完啦，继续加油！</p>');
    updateBookCounts();
    return;
  }
  const idx = i % wrongs.length;
  const r = wrongs[idx];
  openModal("错题本",
    `<p class="muted">第 ${idx + 1} / ${wrongs.length} 题 · 做对自动移除，做错保留可再试</p>` +
    wrongItemHTML(r) +
    `<div class="wrong-next-row"></div>`);
  wireWrongItem(r, idx);
}

function wireWrongItem(r, i) {
  const item = document.querySelector(`.modal-item[data-id="${r.id}"]`);
  if (!item) return;
  const fb = item.querySelector(".redo-fb");
  const box = item.querySelector(".related-box");
  const nav = document.querySelector(".wrong-next-row");
  // 做对做错都提供「下一题 + 练同类题」；练同类题在原弹窗内联展示
  const showNav = (nextIdx) => {
    if (!nav) return;
    nav.innerHTML = '<button class="primary-btn wrong-next">下一题 →</button><button class="ghost-btn wrong-related">🎯 练同类题</button>';
    nav.querySelector(".wrong-next").addEventListener("click", () => showWrongAt(nextIdx));
    nav.querySelector(".wrong-related").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "⏳ 生成中…";
      try {
        const data = await api("/api/related", { question: r });
        btn.remove();
        if (box) renderRelatedPractice(box, data);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "🎯 练同类题";
        if (box) box.innerHTML = `<p class="muted">⚠️ ${escapeHtml(err.message)}</p>`;
      }
    });
  };
  const done = () => {
    fb.innerHTML = '<span class="sugg">✅ 正确！已从错题本移除</span>';
    store.markReviewed(r.id);
    updateBookCounts();
    showNav(i);   // 已移除，下一题在索引 i
  };
  const wrong = (msg) => {
    fb.innerHTML = msg;
    showNav(i + 1);   // 未移除，下一题在索引 i+1
  };
  if (r.type === "mcq") {
    item.querySelectorAll(".redo-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.letter === r.answer) done();
        else wrong('<span class="muted">❌ 再想想</span>');
      });
    });
  } else if (r.type === "fill") {
    const input = item.querySelector(".redo-input");
    item.querySelector(".redo-submit").addEventListener("click", () => {
      const v = input.value.trim().toLowerCase();
      if (v === String(r.answer).trim().toLowerCase()) done();
      else wrong(`<span class="muted">❌ 正确答案：${escapeHtml(r.answer)}</span>`);
    });
  } else {
    item.querySelector(".redo-done").addEventListener("click", () => {
      store.markReviewed(r.id);
      updateBookCounts();
      setTimeout(() => showWrongAt(i), 400);
    });
  }
}

function renderWrongBook() {
  updateBookCounts();
  showWrongAt(0);
}

function renderReport() {
  const list = store.load().filter((r) => (r.user || "") === (state.user || ""));
  const statsEl = $("#report-stats");
  const booksEl = $("#report-books");
  const profileEl = $("#report-profile");
  const trendEl = $("#report-trend");
  const errorsEl = $("#report-errors");
  const histEl = $("#report-history");

  if (!list.length) {
    statsEl.innerHTML = "";
    booksEl.innerHTML = "";
    profileEl.innerHTML = `<h3>个人学习画像</h3><p class="muted">暂无数据，先去练习几轮吧。</p>`;
    $("#report-advice").innerHTML = "";
    trendEl.innerHTML = "";
    $("#report-tests").innerHTML = "";
    errorsEl.innerHTML = "";
    histEl.innerHTML = "";
    return;
  }

  const chats = list.filter((r) => r.type === "chat");
  const quizzes = list.filter((r) => r.type === "mcq" || r.type === "fill");
  const chatScores = chats.map((r) => r.feedback && r.feedback.overall).filter((v) => v !== null && v !== undefined);
  const avgScore = chatScores.length ? Math.round(chatScores.reduce((a, b) => a + b, 0) / chatScores.length) : null;
  const correctCount = quizzes.filter((r) => r.correct).length;
  const accuracy = quizzes.length ? Math.round((correctCount / quizzes.length) * 100) + "%" : "—";
  const errCount = chats.reduce((a, r) => a + ((r.feedback && r.feedback.errors) || []).length, 0);

  statsEl.innerHTML = `
    <div class="stat-card"><div class="num">${list.length}</div><div class="label">练习总次数</div></div>
    <div class="stat-card"><div class="num">${avgScore !== null ? avgScore : "—"}</div><div class="label">对话平均分</div></div>
    <div class="stat-card"><div class="num">${accuracy}</div><div class="label">题目正确率</div></div>
    <div class="stat-card"><div class="num">${errCount}</div><div class="label">累计纠错条数</div></div>`;

  // 错题本 / 重点本入口（点击进弹窗查看）
  const wrongs = list.filter((r) => (r.type === "mcq" || r.type === "fill" || r.type === "match") && r.correct === false && !r.reviewed);
  const favs = favStore.load();
  booksEl.innerHTML = `<h3>我的本子</h3><div class="books-row">
    <button class="book-card" id="book-wrong"><span>📕 错题本</span><span class="book-count">${wrongs.length} 道</span></button>
    <button class="book-card" id="book-fav"><span>⭐ 重点本</span><span class="book-count">${favs.length} 道</span></button>
  </div>`;
  $("#book-wrong").addEventListener("click", () => renderWrongBook());
  $("#book-fav").addEventListener("click", () => {
    if (!favs.length) { openModal("重点本", '<p class="muted">还没有收藏，去题目右上角点 ⭐ 收藏吧。</p>'); return; }
    openModal("重点本", favs.map((f) => `<div class="modal-item">${questionDetailHTML(f)}</div>`).join(""));
  });

  // 个人画像：分项平均 + 强弱项 + 详细统计
  const dims = { task: [], grammar: [], vocab: [], coherence: [] };
  chats.forEach((r) => {
    const s = r.feedback && r.feedback.scores;
    if (s) for (const k in dims) if (typeof s[k] === "number") dims[k].push(s[k]);
  });
  const dimLabels = { task: "任务完成度", grammar: "语法准确性", vocab: "词汇丰富度", coherence: "连贯性" };
  const entries = Object.keys(dimLabels).map((k) => ({
    k, label: dimLabels[k],
    avg: dims[k].length ? Math.round(dims[k].reduce((a, b) => a + b, 0) / dims[k].length) : 0,
  }));
  const strong = entries.reduce((a, b) => (b.avg >= a.avg ? b : a), entries[0]);
  const weak = entries.reduce((a, b) => (b.avg <= a.avg ? b : a), entries[0]);
  const band = avgScore !== null ? bandFromScore(avgScore) : "—";

  // 更详细的统计
  const allWords = chats.map((r) => (r.userText || "").split(/\s+/).filter(Boolean));
  const totalWords = allWords.reduce((a, ws) => a + ws.length, 0);
  const avgTurnWords = chats.length ? Math.round(totalWords / chats.length) : 0;
  const vocabSet = new Set();
  allWords.forEach((ws) => ws.forEach((w) => vocabSet.add(w.toLowerCase())));
  const vocabDiv = totalWords ? Math.round((vocabSet.size / totalWords) * 100) : 0;
  const activeDays = new Set(chats.map((r) => new Date(r.time).toDateString())).size;

  profileEl.innerHTML = `
    <h3>个人学习画像</h3>
    <div class="profile-hero">
      <div class="profile-band">
        <div class="num">${band}</div>
        <div class="label">预估 CEFR 等级</div>
      </div>
      <div class="profile-sw">
        <div class="sw strong">💪 强项：${strong.label}（${strong.avg}）</div>
        <div class="sw weak">🎯 待提升：${weak.label}（${weak.avg}）</div>
      </div>
    </div>
    <div class="profile-detail">
      <div><span class="d-num">${totalWords}</span><span class="d-label">累计输出词数</span></div>
      <div><span class="d-num">${avgTurnWords}</span><span class="d-label">每次平均词数</span></div>
      <div><span class="d-num">${vocabDiv}%</span><span class="d-label">词汇多样性</span></div>
      <div><span class="d-num">${activeDays}</span><span class="d-label">活跃天数</span></div>
    </div>
    <div class="hbar-list">
      ${entries.map((e) => `
        <div class="hbar">
          <div class="hbar-label">${e.label}</div>
          <div class="hbar-track"><i style="width:${Math.min(100, e.avg)}%"></i></div>
          <div class="hbar-value">${e.avg}</div>
        </div>`).join("")}
    </div>`;

  // 分数趋势
  trendEl.innerHTML = `<h3>分数趋势</h3>` + (chatScores.length
    ? lineChartSVG(chatScores.slice(-30)) + `<p class="muted chart-note">横轴 = 对话练习次序 · 纵轴 = 综合分（0–100）</p>`
    : `<p class="muted">完成对话练习后，这里会显示分数变化趋势。</p>`);

  // 分维度趋势
  const dimKeys = { grammar: "语法", vocab: "词汇", coherence: "连贯" };
  const dimCharts = Object.keys(dimKeys).map((k) => {
    const scores = chats.map((r) => (r.feedback && r.feedback.scores && typeof r.feedback.scores[k] === "number" ? r.feedback.scores[k] : null)).filter((v) => v !== null);
    return scores.length >= 2 ? `<div class="dim-chart"><p class="muted">${dimKeys[k]}趋势</p>${lineChartSVG(scores.slice(-30))}</div>` : "";
  }).join("");
  if (dimCharts) trendEl.innerHTML += `<div class="dim-trend">${dimCharts}</div>`;

  // 能力测试记录（前测 / 后测）
  const tests = list.filter((r) => r.type === "test");
  const testsEl = $("#report-tests");
  if (tests.length) {
    const testItems = tests.map((t, i) => `
      <div class="hist-item">
        <div class="hist-top"><span>第 ${i + 1} 次 · ${new Date(t.time).toLocaleString("zh-CN")}</span>
        <span class="hscore">${t.overall} (${t.band})</span></div>
        ${t.comment ? `<div class="hist-ai">${escapeHtml(t.comment)}</div>` : ""}
      </div>`).join("");
    testsEl.innerHTML = `<h3>能力测试记录（前测 / 后测）</h3>` +
      lineChartSVG(tests.map((t) => t.overall)) +
      `<p class="muted chart-note">横轴 = 测试次序 · 对比第一次（前测）与最近一次（后测）</p>` +
      testItems;
  } else {
    testsEl.innerHTML = "";
  }

  // 错误分布
  const errMap = {};
  chats.forEach((r) => ((r.feedback && r.feedback.errors) || []).forEach((e) => {
    const t = e.type || "其他";
    errMap[t] = (errMap[t] || 0) + 1;
  }));
  const errEntries = Object.entries(errMap).sort((a, b) => b[1] - a[1]);
  const maxErr = errEntries.length ? errEntries[0][1] : 1;
  errorsEl.innerHTML = `<h3>错误类型分布</h3>` + (errEntries.length
    ? `<div class="hbar-list">${errEntries.map(([t, n]) => `
        <div class="hbar">
          <div class="hbar-label">${escapeHtml(t)}</div>
          <div class="hbar-track"><i style="width:${Math.round((n / maxErr) * 100)}%"></i></div>
          <div class="hbar-value">${n}</div>
        </div>`).join("")}</div>`
    : `<p class="muted">暂无纠错记录。</p>`);

  // 学习建议（真·个性化：优先 LLM 生成，失败则用本地建议兜底）
  const adviceEl = $("#report-advice");
  adviceEl.innerHTML = `<h3>学习建议</h3><p class="muted">正在生成个性化建议…</p>`;
  const summary = {
    sig: list.length + ":" + list[list.length - 1].time,
    band, overall: avgScore, chatCount: chats.length, quizAccuracy: accuracy,
    dimensions: entries.map((e) => ({ label: e.label, avg: e.avg })),
    topErrors: errEntries.slice(0, 5),
  };
  loadAdvice(summary)
    .then((data) => renderAdvice(adviceEl, data))
    .catch(() => renderAdvice(adviceEl, staticAdvice(entries, errEntries)));

  // 历史（点击查看详情，不直接展开）
  const reversed = list.slice().reverse();
  histEl.innerHTML = `<h3>练习历史（点击查看详情）</h3>` + reversed.map((r, i) => {
    const idx = list.length - 1 - i;
    return `<button class="hist-btn" data-idx="${idx}">${recordSummaryHTML(r)}</button>`;
  }).join("");
  histEl.querySelectorAll(".hist-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      openModal("练习详情", recordDetailHTML(list[Number(btn.dataset.idx)]));
    });
  });
}

// 各维度「怎么做」的本地建议（LLM 失败时的兜底）
const DIM_GUIDE = {
  task: "① 先用一句话直接回答，再展开；② 用 First / Second / Finally 组织要点；③ 结尾总结一句。",
  grammar: "① 每次回看 AI 的纠错并大声改读；② 专项练第三人称单数和时态；③ 写 3 个含连接词的复合句。",
  vocab: "① 每轮挑 1 个生词各造 3 句；② 把简单词换成更准的同义词（good→helpful/impressive）；③ 记固定搭配而不是孤立背单词。",
  coherence: "① 多用 and / but / because / so 连接；② 回答前先想「观点→原因→例子」；③ 避免一句一个意思断着说。",
};

function staticAdvice(entries, errEntries) {
  const sorted = [...entries].sort((a, b) => b.avg - a.avg);
  const weak2 = sorted.slice(-2).reverse();
  const points = weak2.map((e) => ({ focus: e.label, advice: DIM_GUIDE[e.k] }));
  let summary = "根据你近期的练习，建议优先提升：" + weak2.map((e) => e.label).join(" 和 ") + "。";
  if (errEntries.length) summary += " 你最常犯的错误是「" + errEntries[0][0] + "」，请重点留意。";
  return { summary, points };
}

function renderAdvice(el, data) {
  const summary = data && data.summary ? escapeHtml(data.summary) : "";
  const points = (data && data.points) || [];
  el.innerHTML = `<h3>学习建议</h3>` +
    (summary ? `<p class="advice-summary">💬 ${summary}</p>` : "") +
    (points.length
      ? `<div class="advice-list">${points.map((p, i) => `
          <div class="advice-point">
            <div class="advice-focus">${i + 1}. ${escapeHtml(p.focus || "")}</div>
            <div class="advice-how">${escapeHtml(p.advice || "").replace(/\n/g, "<br>")}</div>
          </div>`).join("")}</div>`
      : `<p class="muted">暂无建议。</p>`);
}

async function loadAdvice(summary) {
  const cacheKey = "english-coach-advice-" + (state.user || "default");
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
    if (cached && cached.sig === summary.sig) return cached.data;
  } catch (e) {}
  const data = await api("/api/advice", { summary });
  try { localStorage.setItem(cacheKey, JSON.stringify({ sig: summary.sig, data })); } catch (e) {}
  return data;
}

$("#export-btn").addEventListener("click", () => {
  const list = store.load().filter((r) => (r.user || "") === (state.user || ""));
  const blob = new Blob([JSON.stringify(list, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "english-coach-data-" + (state.user || "user") + ".json";
  a.click();
  URL.revokeObjectURL(a.href);
});

$("#clear-btn").addEventListener("click", () => {
  if (confirm("确定清空所有学习记录吗？")) { store.clear(); renderReport(); }
});

// ---------------- 背景轻音乐（公开版权钢琴曲，自动循环播放） ----------------
const bgAudio = $("#bg-music");
const musicBtn = $("#music-btn");
const volumeSlider = $("#volume-slider");

function tryPlayMusic() {
  if (bgAudio) bgAudio.play().catch(() => {});
}

// 自动播放：浏览器可能拦截声音自动播放，被拦截时在用户第一次交互（点击/按键）时启动
function startAutoplay() {
  if (!bgAudio) return;
  tryPlayMusic();
  if (bgAudio.paused) {
    const resume = () => {
      tryPlayMusic();
      if (!bgAudio.paused) {
        window.removeEventListener("pointerdown", resume);
        window.removeEventListener("keydown", resume);
      }
    };
    window.addEventListener("pointerdown", resume);
    window.addEventListener("keydown", resume);
  }
}

// 音量高低（左低右高），初始 50%
if (bgAudio) bgAudio.volume = 0.5;
if (volumeSlider) volumeSlider.addEventListener("input", () => {
  if (!bgAudio) return;
  const v = Number(volumeSlider.value) / 100;
  bgAudio.volume = v;
  if (v > 0) {
    musicBtn.textContent = "🔊";
    musicBtn.classList.remove("muted");
    if (bgAudio.paused) tryPlayMusic();
  } else {
    musicBtn.textContent = "🔇";
    musicBtn.classList.add("muted");
  }
});

if (musicBtn) musicBtn.addEventListener("click", () => {
  if (!bgAudio) return;
  if (bgAudio.paused || bgAudio.volume === 0) {
    if (bgAudio.volume === 0) { bgAudio.volume = 0.5; volumeSlider.value = 50; }
    tryPlayMusic();
    musicBtn.textContent = "🔊";
    musicBtn.classList.remove("muted");
  } else {
    bgAudio.pause();
    musicBtn.textContent = "🔇";
    musicBtn.classList.add("muted");
  }
});

// ---------------- 进入页（登录） ----------------
const loginOverlay = $("#login-overlay");
const loginName = $("#login-name");
const loginKey = $("#login-key");
const loginAzureKey = $("#login-azure-key");
const loginAzureRegion = $("#login-azure-region");
const loginLevel = $("#login-level");
const loginBtn = $("#login-btn");

function doLogin() {
  const name = loginName.value.trim();
  const key = loginKey.value.trim();
  const lvl = loginLevel.value;
  loginName.style.borderColor = "";
  loginKey.style.borderColor = "";
  loginLevel.style.borderColor = "";
  let ok = true;
  if (!name) {
    loginName.style.borderColor = "var(--danger)";
    loginName.focus();
    ok = false;
  }
  if (!lvl) {
    loginLevel.style.borderColor = "var(--danger)";
    if (ok) loginLevel.focus();
    ok = false;
  }
  if (!ok) return;
  state.user = name;
  state.level = lvl;
  state.personalKey = key;
  state.personalAzureKey = loginAzureKey.value.trim();
  state.personalAzureRegion = loginAzureRegion.value.trim();
  loginOverlay.hidden = true;
  chatEl.innerHTML = "";
  addSystem(`欢迎，${name}！请在上方选择一个场景开始练习。`);
  quizScore.c = 0; quizScore.t = 0; updateQuizScore();
  setTimeout(updateMicHint, 150);   // 登录后显示语音按键提示
}

loginBtn.addEventListener("click", doLogin);
loginName.addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
loginKey.addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });

// 返回首页（重新填写名字 / API key）
const homeBtn = $("#home-btn");
homeBtn.addEventListener("click", () => {
  state.user = "";
  state.personalKey = "";
  state.personalAzureKey = "";
  state.personalAzureRegion = "";
  state.level = "";
  lastPronLevel = "";
  state.scenario = null;
  state.history = [];
  state.quizAnswered = false;
  loginName.value = "";
  loginKey.value = "";
  loginAzureKey.value = "";
  loginAzureRegion.value = "";
  loginLevel.value = "";
  loginOverlay.hidden = false;
  micHintDismissed = false;   // 回到首页后重置，下次登录重新提示
  micHint.hidden = true;
  quizScore.c = 0; quizScore.t = 0;
  renderScenarios();
  inputEl.disabled = true;
  setBusy(false);
  loginName.focus();
});

// ---------------- 启动 ----------------
renderScenarios();
setBusy(false);
startAutoplay();   // 背景音乐自动播放
