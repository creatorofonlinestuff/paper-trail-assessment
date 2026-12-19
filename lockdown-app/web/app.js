import { getOrCreateVaultKey, loadSealed, saveSealed } from './vault.js';

const LOCAL_ANSWERS_KEY = 'pt:lockdown:answers';
const POLL_MS = 5000;

const els = {
  examMeta: document.getElementById('exam-meta'),
  timer: document.getElementById('timer'),
  lockBadge: document.getElementById('lock-badge'),
  fullscreenBtn: document.getElementById('fullscreen-btn'),
  paperTitle: document.getElementById('paper-title'),
  paperSubject: document.getElementById('paper-subject'),
  paperMarks: document.getElementById('paper-marks'),
  questions: document.getElementById('questions'),
  navigator: document.getElementById('navigator'),
  saveState: document.getElementById('save-state'),
  submitBtn: document.getElementById('submit-btn'),
  submitDialog: document.getElementById('submit-dialog'),
  receipt: document.getElementById('receipt'),
  receiptMeta: document.getElementById('receipt-meta'),
  returnBanner: document.getElementById('return-banner'),
  returnHeadline: document.getElementById('return-headline'),
  returnDetail: document.getElementById('return-detail'),
  returnPill: document.getElementById('return-pill'),
  returnHint: document.getElementById('return-hint'),
  lockOverlay: document.getElementById('lock-overlay'),
  lockReason: document.getElementById('lock-reason'),
};

const state = {
  nonce: '',
  exam: null,
  answers: {},
  rendered: false,
  endsAtMs: 0,
  clockOffsetMs: 0,
  submitted: false,
  autoSubmitted: false,
  locked: false,
  returnSignature: '',
  vaultSecret: '',
  dirty: new Set(),
  saveTimer: null,
  saveChain: Promise.resolve(),
  hiddenAt: 0,
};

function setSaveState(text) {
  els.saveState.textContent = text;
}

async function fetchSession() {
  const res = await fetch('/api/session', { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Session unavailable (${res.status})`);
  return res.json();
}

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function applySession(session) {
  const firstSession = !state.exam;
  const serverNowMs = Date.parse(session.serverNow);
  if (Number.isFinite(serverNowMs)) state.clockOffsetMs = serverNowMs - Date.now();
  state.nonce = session.sessionNonce || state.nonce;
  state.exam = session.exam;
  const endsAtMs = Date.parse(session.attempt?.endsAt || '');
  if (Number.isFinite(endsAtMs)) state.endsAtMs = endsAtMs;

  els.examMeta.textContent = `${session.exam.subject} · ${session.exam.durationMinutes} min · AES-256-GCM vault`;
  els.lockBadge.textContent = session.lockdown?.badge || 'Kiosk active';
  els.lockBadge.classList.toggle('is-danger', Boolean(session.lockdown?.locked));
  state.locked = Boolean(session.lockdown?.locked);
  els.lockOverlay.hidden = !state.locked;
  if (state.locked) {
    els.lockReason.textContent = session.lockdown?.reason || 'This attempt is locked until your teacher unlocks it.';
  }

  const attempt = session.attempt || {};
  const returned = Boolean(attempt.returnedAt) && Number(attempt.returnedCount || 0) > 0;
  const signature = `${attempt.returnedAt || ''}:${attempt.returnedCount || 0}:${attempt.status}`;
  if (returned && attempt.status === 'in_progress' && signature !== state.returnSignature) {
    state.returnSignature = signature;
    state.submitted = false;
    state.autoSubmitted = false;
    els.receipt.hidden = true;
    els.returnBanner.hidden = false;
    els.returnHeadline.textContent = 'Your teacher returned this paper for revision';
    const endLabel = Number.isFinite(endsAtMs)
      ? new Date(endsAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';
    els.returnDetail.textContent =
      `${attempt.returnedMinutes || 0} minute revision window` +
      (endLabel ? ` · ends ${endLabel}` : '') +
      (attempt.returnNote ? ` · “${attempt.returnNote}”` : '');
    els.returnPill.textContent = `Returned ×${attempt.returnedCount}`;
    els.returnHint.textContent = 'Revision in progress: your custom timer is shown above.';
    setEditable(true);
  }

  if (attempt.status === 'submitted') {
    state.submitted = true;
    setEditable(false);
    showReceipt(attempt);
  }

  if (firstSession) renderPaper();
}

function showReceipt(attempt) {
  els.receipt.hidden = false;
  els.receiptMeta.textContent = attempt.submittedAt
    ? `Submitted ${new Date(attempt.submittedAt).toLocaleString()} · waiting for your teacher`
    : 'Waiting for your teacher';
}

function setEditable(editable) {
  document.querySelectorAll('.answer-input, .option input').forEach((node) => {
    node.disabled = !editable || state.locked;
  });
  els.submitBtn.disabled = !editable || state.locked;
}

function renderPaper() {
  const exam = state.exam;
  if (!exam || state.rendered) return;
  state.rendered = true;
  els.paperTitle.textContent = exam.title;
  els.paperSubject.textContent = String(exam.subject || 'General').toUpperCase();
  const questions = Array.isArray(exam.questions) ? exam.questions : [];
  const totalMarks = questions.reduce((sum, q) => sum + Number(q.marks || 0), 0);
  els.paperMarks.textContent = `${totalMarks} marks`;

  els.questions.textContent = '';
  els.navigator.textContent = '';

  questions.forEach((question, index) => {
    const id = String(question.id || `q${index + 1}`);
    const article = document.createElement('article');
    article.className = 'question';
    article.id = `question-${id}`;

    const head = document.createElement('div');
    head.className = 'question-head';
    const label = document.createElement('span');
    label.className = 'question-label';
    label.textContent = `Question ${question.label || index + 1}`;
    const marks = document.createElement('span');
    marks.className = 'question-marks';
    marks.textContent = `${Number(question.marks || 1)} mark${Number(question.marks || 1) === 1 ? '' : 's'}`;
    head.append(label, marks);

    const prompt = document.createElement('p');
    prompt.className = 'question-prompt';
    prompt.textContent = String(question.prompt || '');
    article.append(head, prompt);

    const options = Array.isArray(question.options) ? question.options : [];
    if (options.length > 0) {
      const list = document.createElement('div');
      list.className = 'option-list';
      options.forEach((option, optionIndex) => {
        const optionLabel = document.createElement('label');
        optionLabel.className = 'option';
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `answer-${id}`;
        input.value = String(option);
        input.id = `answer-${id}-${optionIndex}`;
        input.disabled = state.submitted || state.locked;
        input.addEventListener('change', () => setAnswer(id, input.value));
        const text = document.createElement('span');
        text.textContent = String(option);
        optionLabel.append(input, text);
        list.append(optionLabel);
      });
      article.append(list);
    } else if (String(question.type || '') === 'short') {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'answer-input';
      input.id = `answer-${id}`;
      input.placeholder = 'Type your answer…';
      input.disabled = state.submitted || state.locked;
      input.addEventListener('input', () => setAnswer(id, input.value));
      article.append(input);
    } else {
      const textarea = document.createElement('textarea');
      textarea.className = 'answer-input';
      textarea.id = `answer-${id}`;
      textarea.rows = 5;
      textarea.placeholder = 'Write your answer…';
      textarea.disabled = state.submitted || state.locked;
      textarea.addEventListener('input', () => setAnswer(id, textarea.value));
      article.append(textarea);
    }

    els.questions.append(article);

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'nav-chip';
    chip.dataset.questionId = id;
    chip.textContent = String(question.label || index + 1);
    chip.addEventListener('click', () => {
      article.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.querySelectorAll('.nav-chip').forEach((node) => node.classList.remove('is-active'));
      chip.classList.add('is-active');
    });
    els.navigator.append(chip);
  });

  restoreLocalAnswers(questions);
}

async function restoreLocalAnswers(questions) {
  try {
    const cached = await loadSealed(localStorage, LOCAL_ANSWERS_KEY, state.vaultSecret);
    if (!cached) return;
    for (const question of questions) {
      const id = String(question.id || '');
      if (cached[id] != null && state.answers[id] == null) {
        state.answers[id] = cached[id];
        const field = document.getElementById(`answer-${id}`);
        if (field && 'value' in field) field.value = cached[id];
        const radio = document.querySelector(`input[name="answer-${id}"][value="${CSS.escape(String(cached[id]))}"]`);
        if (radio) radio.checked = true;
        markAnswered(id);
      }
    }
    setSaveState('Restored encrypted local answers');
  } catch {
    setSaveState('No local answers to restore');
  }
}

function markAnswered(id) {
  const chip = document.querySelector(`.nav-chip[data-question-id="${CSS.escape(id)}"]`);
  if (chip) chip.classList.toggle('is-answered', Boolean(String(state.answers[id] ?? '').trim()));
}

function setAnswer(id, value) {
  state.answers[id] = value;
  markAnswered(id);
  state.dirty.add(id);
  setSaveState('Encrypting…');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(flushAnswers, 700);
}

function flushAnswers() {
  const ids = [...state.dirty];
  state.dirty.clear();
  if (!ids.length) return state.saveChain;
  state.saveChain = state.saveChain.then(async () => {
    try {
      for (const id of ids) {
        const res = await fetch('/api/answers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-PT-Session': state.nonce },
          body: JSON.stringify({ questionId: id, answer: state.answers[id] }),
        });
        if (!res.ok) throw new Error(`save failed (${res.status})`);
      }
      await saveSealed(localStorage, LOCAL_ANSWERS_KEY, state.answers, state.vaultSecret);
      setSaveState(`Saved · ${new Date().toLocaleTimeString()} · AES-256-GCM`);
    } catch (error) {
      ids.forEach((id) => state.dirty.add(id));
      setSaveState(`Not saved: ${error.message}`);
    }
  });
  return state.saveChain;
}

function tick() {
  if (!state.endsAtMs) return;
  const remaining = Math.max(0, Math.floor((state.endsAtMs - (Date.now() + state.clockOffsetMs)) / 1000));
  els.timer.textContent = formatClock(remaining);
  els.timer.classList.toggle('is-warning', remaining <= 300 && remaining > 60);
  els.timer.classList.toggle('is-urgent', remaining <= 60);
  if (remaining <= 0 && !state.submitted && !state.autoSubmitted && !state.locked) {
    state.autoSubmitted = true;
    submitPaper('time_expired');
  }
}

async function submitPaper(reason) {
  await flushAnswers();
  try {
    const res = await fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PT-Session': state.nonce },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) throw new Error(`submit failed (${res.status})`);
    state.submitted = true;
    setEditable(false);
    showReceipt({ submittedAt: new Date().toISOString() });
    await pollSession();
  } catch (error) {
    setSaveState(`Submit failed: ${error.message}`);
  }
}

async function pollSession() {
  try {
    applySession(await fetchSession());
  } catch {
    els.lockBadge.textContent = 'Reconnecting…';
  }
}

function recordFocusLoss(seconds) {
  fetch('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PT-Session': state.nonce },
    body: JSON.stringify({ type: 'focus_lost', durationSeconds: seconds }),
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data) return;
      els.lockBadge.textContent = data.badge || els.lockBadge.textContent;
      if (data.locked) {
        state.locked = true;
        els.lockOverlay.hidden = false;
        els.lockReason.textContent = 'Focus exit limit reached. Ask your teacher to unlock this paper.';
        setEditable(false);
      }
    })
    .catch(() => {});
}

function wireEvents() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      state.hiddenAt = Date.now();
    } else if (state.hiddenAt) {
      const seconds = Math.max(1, Math.round((Date.now() - state.hiddenAt) / 1000));
      state.hiddenAt = 0;
      recordFocusLoss(seconds);
    }
  });

  els.fullscreenBtn.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  });

  els.submitBtn.addEventListener('click', () => els.submitDialog.showModal());

  els.submitDialog.addEventListener('close', () => {
    if (els.submitDialog.returnValue === 'submit') submitPaper('student');
  });

  window.addEventListener('beforeunload', (event) => {
    if (state.dirty.size > 0) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

async function boot() {
  state.vaultSecret = getOrCreateVaultKey(localStorage);
  wireEvents();
  try {
    applySession(await fetchSession());
  } catch (error) {
    els.examMeta.textContent = error.message;
    return;
  }
  setInterval(pollSession, POLL_MS);
  setInterval(tick, 1000);
  tick();
}

boot();
