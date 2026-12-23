const state = {
  curriculum: [],
  role: 'student',
  pending: null,
};

const els = {
  tokenBtn: document.getElementById('toggle-token-btn'),
  tokenPanel: document.getElementById('token-panel'),
  apiBase: document.getElementById('api-base'),
  apiToken: document.getElementById('api-token'),
  saveTokenBtn: document.getElementById('save-token-btn'),
  roleStudent: document.getElementById('role-student'),
  roleTeacher: document.getElementById('role-teacher'),
  subjectSelect: document.getElementById('subject-select'),
  termSelect: document.getElementById('term-select'),
  topicSelect: document.getElementById('topic-select'),
  clipText: document.getElementById('clip-text'),
  clipSubmit: document.getElementById('clip-submit-btn'),
  drillBtn: document.getElementById('drill-btn'),
  drillItems: document.getElementById('drill-items'),
  statusMsg: document.getElementById('status-msg'),
};

function setStatus(message, tone = '') {
  els.statusMsg.textContent = message;
  els.statusMsg.className = `status ${tone}`.trim();
}

function baseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

async function getSettings() {
  return chrome.storage.local.get(['apiBase', 'apiToken']);
}

function setRole(role) {
  state.role = role === 'teacher' ? 'teacher' : 'student';
  const isStudent = state.role === 'student';
  els.roleStudent.classList.toggle('active', isStudent);
  els.roleTeacher.classList.toggle('active', !isStudent);
  els.roleStudent.setAttribute('aria-selected', String(isStudent));
  els.roleTeacher.setAttribute('aria-selected', String(!isStudent));
  els.clipSubmit.textContent = isStudent ? 'Save to term portfolio' : 'Add to unit plan';
}

function option(value, label) {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = label;
  return node;
}

function fillSubjects() {
  els.subjectSelect.replaceChildren();
  if (state.curriculum.length === 0) {
    els.subjectSelect.appendChild(option('', 'No subjects yet'));
    fillTerms();
    return;
  }
  for (const subject of state.curriculum) {
    els.subjectSelect.appendChild(option(subject.subjectId, subject.subjectTitle || 'Subject'));
  }
  fillTerms();
}

function currentSubject() {
  return state.curriculum.find((subject) => subject.subjectId === els.subjectSelect.value) || null;
}

function fillTerms() {
  const subject = currentSubject();
  els.termSelect.replaceChildren();
  if (!subject || !Array.isArray(subject.terms) || subject.terms.length === 0) {
    els.termSelect.appendChild(option('', 'No terms yet'));
    fillTopics();
    return;
  }
  for (const term of subject.terms) {
    els.termSelect.appendChild(option(term.termId, `Term ${term.termNumber}: ${term.termTitle}`));
  }
  fillTopics();
}

function fillTopics() {
  const subject = currentSubject();
  const term = subject?.terms?.find((entry) => entry.termId === els.termSelect.value);
  els.topicSelect.replaceChildren();
  els.topicSelect.appendChild(option('', 'Term overview (no topic)'));
  for (const topic of term?.topics || []) {
    els.topicSelect.appendChild(option(topic.topicId, topic.topicTitle));
  }
}

async function captureActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/i.test(tab.url || '')) return;
    state.pending = { sourceUrl: tab.url, title: tab.title || 'Web research clip' };
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => String(window.getSelection() ?? ''),
    });
    if (result) els.clipText.value = result;
  } catch {
    // Restricted pages (chrome://, the web store) cannot be scripted.
  }
}

async function refreshContext() {
  const { apiBase, apiToken } = await getSettings();
  if (!apiToken) {
    els.tokenPanel.hidden = false;
    els.tokenBtn.setAttribute('aria-expanded', 'true');
    setStatus('Paste an IT-generated token to sync subjects and terms.');
    return;
  }
  try {
    const res = await fetch(`${baseUrl(apiBase || els.apiBase.value)}/api/ext/v1/context`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      setStatus(data.error || `Could not connect (${res.status}).`, 'bad');
      return;
    }
    state.curriculum = Array.isArray(data.curriculum) ? data.curriculum : [];
    fillSubjects();
    const unread = Array.isArray(data.notifications) ? data.notifications.length : 0;
    setStatus(unread > 0 ? `${unread} unread smart nudge(s).` : 'Connected.', 'ok');
  } catch {
    setStatus('Network error while contacting Papertrail.', 'bad');
  }
}

async function load() {
  const { apiBase, apiToken, pendingClip } = await getSettings();
  if (apiBase) els.apiBase.value = apiBase;
  if (apiToken) els.apiToken.value = apiToken;

  if (pendingClip?.selectedText) {
    state.pending = pendingClip;
    els.clipText.value = pendingClip.selectedText;
  } else {
    await captureActiveTab();
  }
  await refreshContext();
}

els.tokenBtn.addEventListener('click', () => {
  const next = els.tokenPanel.hidden;
  els.tokenPanel.hidden = !next;
  els.tokenBtn.setAttribute('aria-expanded', String(next));
});

els.roleStudent.addEventListener('click', () => setRole('student'));
els.roleTeacher.addEventListener('click', () => setRole('teacher'));
els.subjectSelect.addEventListener('change', fillTerms);
els.termSelect.addEventListener('change', fillTopics);

els.saveTokenBtn.addEventListener('click', async () => {
  const token = els.apiToken.value.trim();
  if (!token.startsWith('pt_ext_')) {
    setStatus('A Papertrail extension token starts with pt_ext_.', 'bad');
    return;
  }
  await chrome.storage.local.set({ apiBase: baseUrl(els.apiBase.value), apiToken: token });
  els.tokenPanel.hidden = true;
  els.tokenBtn.setAttribute('aria-expanded', 'false');
  await refreshContext();
});

els.clipSubmit.addEventListener('click', async () => {
  const { apiBase, apiToken } = await getSettings();
  if (!apiToken) {
    setStatus('Connect a token first.', 'bad');
    return;
  }
  const subjectId = els.subjectSelect.value;
  const termId = els.termSelect.value;
  const topicId = els.topicSelect.value;
  const selectedText = els.clipText.value.trim();
  if (!subjectId || !termId || !selectedText) {
    setStatus('Choose a subject, a term and the passage to save.', 'bad');
    return;
  }
  if (state.role === 'teacher' && !topicId) {
    setStatus('Teacher clips need a curriculum topic.', 'bad');
    return;
  }

  els.clipSubmit.disabled = true;
  try {
    const res = await fetch(`${baseUrl(apiBase || els.apiBase.value)}/api/ext/v1/clip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiToken}` },
      body: JSON.stringify({
        portalRole: state.role,
        subjectId,
        termId,
        topicId,
        title: state.pending?.title || 'Web research clip',
        selectedText,
        sourceUrl: state.pending?.sourceUrl || '',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      setStatus(data.error || 'Could not save the clip.', 'bad');
      return;
    }
    await chrome.storage.local.remove('pendingClip');
    setStatus(state.role === 'student' ? 'Saved to your term portfolio.' : 'Added to the unit plan.', 'ok');
  } catch {
    setStatus('Network error while saving the clip.', 'bad');
  } finally {
    els.clipSubmit.disabled = false;
  }
});

function renderDrill(items) {
  els.drillItems.replaceChildren();
  if (!items.length) {
    setStatus('No drill questions for this term yet.');
    return;
  }
  for (const item of items) {
    const card = document.createElement('article');
    card.className = 'drill-item';
    const topic = document.createElement('div');
    topic.className = 'topic';
    topic.textContent = item.topic || 'Adaptive drill';
    const prompt = document.createElement('p');
    prompt.textContent = item.promptText;
    const options = document.createElement('ol');
    for (const choice of item.options || []) {
      const entry = document.createElement('li');
      entry.textContent = choice;
      options.appendChild(entry);
    }
    card.append(topic, prompt, options);
    els.drillItems.appendChild(card);
  }
  setStatus('Finish the drill in Papertrail to get feedback.');
}

els.drillBtn.addEventListener('click', async () => {
  const { apiBase, apiToken } = await getSettings();
  if (!apiToken) {
    setStatus('Connect a token first.', 'bad');
    return;
  }
  const params = new URLSearchParams();
  if (els.termSelect.value) params.set('termId', els.termSelect.value);
  if (els.topicSelect.value) params.set('topicId', els.topicSelect.value);
  els.drillBtn.disabled = true;
  try {
    const res = await fetch(`${baseUrl(apiBase || els.apiBase.value)}/api/ext/v1/quick-drill?${params}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      setStatus(data.error || 'Could not load the drill.', 'bad');
      return;
    }
    renderDrill(Array.isArray(data.items) ? data.items : []);
  } catch {
    setStatus('Network error while loading the drill.', 'bad');
  } finally {
    els.drillBtn.disabled = false;
  }
});

void load();
