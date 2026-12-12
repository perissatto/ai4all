/* ================================================================
   Chat IA — lógica da aplicação
   Front-end estático que conversa com a Messages API da Anthropic
   (direto ou via proxy), com streaming, histórico local e anexos.
   ================================================================ */
(() => {
  'use strict';

  // ---------------- Configuração ----------------
  const CFG = Object.assign({
    appName: 'Assistente IA',
    accentColor: '',
    authMode: 'user',
    apiUrl: 'https://api.anthropic.com',
    models: [],
    defaultModel: '',
    fetchModelsFromApi: true,
    maxTokens: 8192,
    systemPrompt: '',
    disclaimer: '',
    anthropicVersion: '2023-06-01',
    storagePrefix: 'assistente-ia'
  }, window.APP_CONFIG || {});

  const LIMITS = { image: 5 * 1024 * 1024, pdf: 30 * 1024 * 1024, text: 1024 * 1024, files: 10 };
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const TEXT_EXT = /\.(txt|md|csv|json|js|ts|py|java|cs|html|css|xml|sql|log|ya?ml)$/i;

  // ---------------- Utilidades ----------------
  const $ = (id) => document.getElementById(id);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtSize = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const apiBase = () => String(CFG.apiUrl || '').replace(/\/+$/, '');

  const store = {
    key: (k) => CFG.storagePrefix + ':' + k,
    get(k, d) {
      try { const v = localStorage.getItem(this.key(k)); return v === null ? d : JSON.parse(v); }
      catch { return d; }
    },
    set(k, v) {
      try { localStorage.setItem(this.key(k), JSON.stringify(v)); return true; }
      catch (e) { console.warn('localStorage indisponível/cheio', e); return false; }
    }
  };

  const ICON = {
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>',
    retry: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    logo: '<svg class="logo" viewBox="0 0 24 24"><path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z"/></svg>'
  };

  // ---------------- Estado ----------------
  let settings = Object.assign(
    { name: '', token: '', accessCode: '', customInstructions: '', maxTokens: CFG.maxTokens },
    store.get('settings', {})
  );
  let models = (CFG.models || []).map((m) => ({ ...m, featured: true }));
  let conversations = store.get('conversations', []);
  let currentId = null;
  let selectedModel = store.get('model', CFG.defaultModel || (models[0] && models[0].id) || '');
  const params = new URLSearchParams(location.search);
  const draftAssistants = store.get('assistantsDraft', null);
  const PREVIEW = params.has('preview') && Array.isArray(draftAssistants);
  const ASSISTANTS = ((PREVIEW ? draftAssistants : window.APP_ASSISTANTS) || [])
    .filter((a) => a && a.id && a.name);
  let pending = [];          // anexos aguardando envio
  let controller = null;     // AbortController da geração em andamento

  // ---------------- Elementos ----------------
  const el = {
    app: $('app'), main: $('main'), chat: $('chat'), messages: $('messages'), convList: $('convList'),
    convTitle: $('convTitle'), greeting: $('greeting'), input: $('input'), composer: $('composer'),
    sendBtn: $('sendBtn'), attachBtn: $('attachBtn'), fileInput: $('fileInput'), attachList: $('attachList'),
    modelBtn: $('modelBtn'), modelName: $('modelName'), modelMenu: $('modelMenu'), modelPicker: $('modelPicker'),
    settings: $('settings'), toast: $('toast'), dropOverlay: $('dropOverlay')
  };

  // ---------------- Markdown ----------------
  function md(text) {
    if (window.marked && window.DOMPurify) {
      try {
        return DOMPurify.sanitize(marked.parse(text || '', { gfm: true, breaks: false }));
      } catch (e) { /* cai no fallback */ }
    }
    return '<p>' + esc(text || '').replace(/\n/g, '<br>') + '</p>';
  }

  function enhance(root, highlight) {
    root.querySelectorAll('pre > code').forEach((code) => {
      const pre = code.parentElement;
      if (!pre.parentElement.classList.contains('code-block')) {
        const lang = ((code.className.match(/language-([\w+#-]+)/) || [])[1]) || 'texto';
        const wrap = document.createElement('div');
        wrap.className = 'code-block';
        const head = document.createElement('div');
        head.className = 'code-head';
        head.innerHTML = `<span>${esc(lang)}</span><button type="button">${ICON.copy}<span>Copiar</span></button>`;
        head.querySelector('button').addEventListener('click', (ev) => copyText(code.innerText, ev.currentTarget));
        pre.replaceWith(wrap);
        wrap.append(head, pre);
      }
      if (highlight && window.hljs && !code.dataset.hl) {
        try { hljs.highlightElement(code); } catch { /* ignore */ }
        code.dataset.hl = '1';
      }
    });
    root.querySelectorAll('a[href]').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      ta.remove();
    }
    if (btn) {
      const old = btn.innerHTML;
      btn.innerHTML = ICON.check + (btn.querySelector('span') ? '<span>Copiado</span>' : '');
      setTimeout(() => { btn.innerHTML = old; }, 1400);
    } else toast('Copiado');
  }

  function toast(msg, ms = 2600) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.toast.classList.remove('show'), ms);
  }

  // ---------------- Persistência ----------------
  function slimConversation(c) {
    return {
      ...c,
      messages: c.messages.map((m) => ({
        ...m,
        attachments: (m.attachments || []).map((a) => ({
          name: a.name, type: a.type, kind: a.kind, size: a.size,
          // texto pequeno continua salvo; imagens/PDF só ficam na sessão atual
          text: a.kind === 'text' && a.text && a.text.length < 60000 ? a.text : undefined
        }))
      }))
    };
  }

  function saveConversations() {
    let list = conversations.filter(hasUserMessage).map(slimConversation);
    while (!store.set('conversations', list) && list.length > 1) {
      list = list.slice(0, -1); // remove as mais antigas até caber
    }
  }

  // ---------------- Conversas ----------------
  const current = () => conversations.find((c) => c.id === currentId) || null;
  const hasUserMessage = (c) => c.messages.some((m) => m.role === 'user');
  const assistantOf = (c) => (c && c.assistantId ? ASSISTANTS.find((a) => a.id === c.assistantId) || null : null);
  const currentAssistant = () => assistantOf(current());

  // remove conversas de assistente que o usuário abriu mas não usou
  function dropDrafts(keepId) {
    conversations = conversations.filter((c) => c.id === keepId || hasUserMessage(c));
  }

  function firstName() {
    return (settings.name || '').trim().split(/\s+/)[0] || '';
  }

  // troca {nome} pelo primeiro nome; sem nome, remove também a vírgula antes ("Olá, {nome}!" -> "Olá!")
  function personalize(text) {
    const n = firstName();
    return String(text || '').replace(/(,\s*)?\{nome\}/g, (m, comma) => (n ? (comma || '') + n : ''));
  }

  function startAssistant(id) {
    const a = ASSISTANTS.find((x) => x.id === id);
    if (!a) return;
    if (controller) controller.abort();
    const model = a.model || selectedModel;
    const c = {
      id: uid(), title: a.name, assistantId: a.id, model,
      messages: a.welcome ? [{ role: 'assistant', content: personalize(a.welcome), model, welcome: true }] : [],
      createdAt: Date.now(), updatedAt: Date.now()
    };
    dropDrafts(null);
    conversations.unshift(c);
    currentId = c.id;
    pending = [];
    renderAttachments();
    setModel(model, false);
    renderAll();
    closeSidebarMobile();
    el.input.focus();
  }

  function newConversation() {
    const c = { id: uid(), title: 'Nova conversa', model: selectedModel, messages: [], createdAt: Date.now(), updatedAt: Date.now() };
    conversations.unshift(c);
    currentId = c.id;
    return c;
  }

  function openConversation(id) {
    if (controller) controller.abort();
    dropDrafts(id);
    currentId = id;
    const c = current();
    if (c && c.model && (models.some((m) => m.id === c.model) || assistantOf(c))) setModel(c.model, false);
    renderAll();
    closeSidebarMobile();
    el.input.focus();
  }

  function startNew() {
    if (controller) controller.abort();
    dropDrafts(null);
    currentId = null;
    const pref = store.get('model', CFG.defaultModel);
    if (pref && pref !== selectedModel && models.some((m) => m.id === pref)) setModel(pref, false);
    pending = [];
    renderAttachments();
    renderAll();
    closeSidebarMobile();
    el.input.focus();
  }

  function deleteConversation(id) {
    const c = conversations.find((x) => x.id === id);
    if (!c || !confirm(`Apagar a conversa "${c.title}"?`)) return;
    conversations = conversations.filter((x) => x.id !== id);
    if (currentId === id) currentId = null;
    saveConversations();
    renderAll();
  }

  function makeTitle(text, atts) {
    const t = (text || '').replace(/\s+/g, ' ').trim();
    if (t) return t.length > 48 ? t.slice(0, 48).trim() + '…' : t;
    return atts && atts[0] ? atts[0].name : 'Nova conversa';
  }

  // ---------------- Renderização ----------------
  function greetingText() {
    const h = new Date().getHours();
    const g = h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    const first = (settings.name || '').trim().split(/\s+/)[0];
    return first ? `${g}, ${first}` : `${g}!`;
  }

  function renderConvList() {
    const list = conversations.filter(hasUserMessage).sort((a, b) => b.updatedAt - a.updatedAt);
    el.convList.innerHTML = '';
    if (!list.length) {
      el.convList.innerHTML = '<div class="conv-empty">Suas conversas aparecerão aqui.</div>';
      return;
    }
    for (const c of list) {
      const item = document.createElement('div');
      item.className = 'conv-item' + (c.id === currentId ? ' active' : '');
      const ca = assistantOf(c);
      item.innerHTML = `${ca ? `<span class="ci" title="${esc(ca.name)}">${esc(ca.icon || '🤖')}</span>` : ''}<span class="t" title="${esc(c.title)}">${esc(c.title)}</span><button class="del" title="Apagar" aria-label="Apagar conversa">${ICON.trash}</button>`;
      item.addEventListener('click', () => openConversation(c.id));
      item.querySelector('.del').addEventListener('click', (ev) => { ev.stopPropagation(); deleteConversation(c.id); });
      el.convList.appendChild(item);
    }
  }

  function attachmentChip(a, removable, idx) {
    const div = document.createElement('div');
    div.className = 'att';
    const ext = (a.name.split('.').pop() || a.kind).slice(0, 4);
    const thumb = a.kind === 'image' && a.data
      ? `<img src="data:${a.type};base64,${a.data}" alt="">`
      : `<span class="ico">${esc(ext)}</span>`;
    div.innerHTML = `${thumb}<span class="meta"><span class="nm" title="${esc(a.name)}">${esc(a.name)}</span><span class="sz">${a.size ? fmtSize(a.size) : ''}</span></span>`;
    if (removable) {
      const rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'rm'; rm.title = 'Remover'; rm.innerHTML = ICON.x;
      rm.addEventListener('click', () => { pending.splice(idx, 1); renderAttachments(); });
      div.appendChild(rm);
    }
    return div;
  }

  function renderMessage(m, i, conv) {
    const wrap = document.createElement('div');
    wrap.className = 'msg ' + m.role;
    if (m.role === 'user') {
      const stack = document.createElement('div');
      stack.className = 'stack';
      if (m.attachments && m.attachments.length) {
        const row = document.createElement('div');
        row.className = 'att-row';
        m.attachments.forEach((a) => row.appendChild(attachmentChip(a, false)));
        stack.appendChild(row);
      }
      if (m.content) {
        const b = document.createElement('div');
        b.className = 'bubble';
        b.textContent = m.content;
        stack.appendChild(b);
      }
      wrap.appendChild(stack);
      return wrap;
    }

    // assistente
    const isLast = i === conv.messages.length - 1;
    if (isLast) wrap.classList.add('last');
    const body = document.createElement('div');
    body.className = 'body';
    if (m.content) { body.innerHTML = md(m.content); enhance(body, true); }
    else if (m.streaming) body.innerHTML = `<span class="typing">${ICON.logo}</span>`;
    wrap.appendChild(body);

    if (m.error) {
      const e = document.createElement('div');
      e.className = 'msg-error';
      e.textContent = m.error;
      wrap.appendChild(e);
    } else if (m.stopped) {
      const n = document.createElement('div'); n.className = 'msg-note'; n.textContent = 'Resposta interrompida.'; wrap.appendChild(n);
    } else if (m.stopReason === 'max_tokens') {
      const n = document.createElement('div'); n.className = 'msg-note'; n.textContent = 'A resposta atingiu o limite de tokens. Peça "continue" para seguir.'; wrap.appendChild(n);
    }

    if (!m.streaming) {
      const act = document.createElement('div');
      act.className = 'msg-actions';
      if (m.content) {
        const cp = document.createElement('button');
        cp.title = 'Copiar'; cp.innerHTML = ICON.copy;
        cp.addEventListener('click', () => copyText(m.content, cp));
        act.appendChild(cp);
      }
      if (isLast && !m.welcome) {
        const rt = document.createElement('button');
        rt.title = 'Gerar novamente'; rt.innerHTML = ICON.retry;
        rt.addEventListener('click', regenerate);
        act.appendChild(rt);
      }
      const tag = document.createElement('span');
      tag.className = 'model-tag';
      const ma = assistantOf(conv);
      tag.textContent = ma ? `${ma.name} · ${modelLabel(m.model)}` : modelLabel(m.model);
      act.appendChild(tag);
      wrap.appendChild(act);
    }
    return wrap;
  }

  function renderMessages() {
    const c = current();
    el.messages.innerHTML = '';
    if (!c) return;
    c.messages.forEach((m, i) => el.messages.appendChild(renderMessage(m, i, c)));
    const a = assistantOf(c);
    if (a && Array.isArray(a.starters) && a.starters.length && !hasUserMessage(c)) {
      const box = document.createElement('div');
      box.className = 'starters';
      a.starters.forEach((txt) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = txt;
        b.addEventListener('click', () => { el.input.value = txt; autosize(); send(); });
        box.appendChild(b);
      });
      el.messages.appendChild(box);
    }
  }

  function renderAssistants() {
    const has = ASSISTANTS.length > 0;
    $('asstLabel').hidden = !has;
    const list = $('asstList');
    const cards = $('asstCards');
    list.innerHTML = '';
    cards.innerHTML = '';
    if (!has) return;
    const c = current();
    const activeId = c && !hasUserMessage(c) ? c.assistantId : null;
    ASSISTANTS.forEach((a) => {
      const it = document.createElement('button');
      it.type = 'button';
      it.className = 'asst-item' + (a.id === activeId ? ' active' : '');
      it.title = a.description || a.name;
      it.innerHTML = `<span class="ci">${esc(a.icon || '🤖')}</span><span class="t">${esc(a.name)}</span>`;
      it.addEventListener('click', () => startAssistant(a.id));
      list.appendChild(it);

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'asst-card';
      card.innerHTML = `<span class="ac-icon">${esc(a.icon || '🤖')}</span><span class="ac-txt"><span class="ac-name">${esc(a.name)}</span>${a.description ? `<span class="ac-desc">${esc(a.description)}</span>` : ''}</span>`;
      card.addEventListener('click', () => startAssistant(a.id));
      cards.appendChild(card);
    });
  }

  // trava/destrava o seletor de modelo e mostra o assistente no topo
  function applyAssistantContext() {
    const c = current();
    const a = assistantOf(c);
    const locked = !!(a && a.lockModel);
    el.modelBtn.disabled = locked;
    el.modelBtn.classList.toggle('locked', locked);
    el.modelBtn.title = locked ? 'Modelo definido por este assistente' : 'Escolher modelo';
    if (locked) toggleModelMenu(false);
    el.input.placeholder = a ? `Mensagem para ${a.name}…` : 'Como posso ajudar você hoje?';
    if (a) {
      el.convTitle.innerHTML = `<span class="asst-badge">${esc(a.icon || '🤖')} ${esc(a.name)}</span>` +
        (hasUserMessage(c) && c.title !== a.name ? ` <span class="ct-sub">${esc(c.title)}</span>` : '');
    }
  }

  function renderAll() {
    const c = current();
    const empty = !c || !c.messages.length;
    el.main.classList.toggle('empty', empty);
    el.convTitle.textContent = empty ? '' : c.title;
    el.greeting.textContent = greetingText();
    document.title = empty ? CFG.appName : `${c.title} — ${CFG.appName}`;
    renderConvList();
    renderAssistants();
    renderMessages();
    applyAssistantContext();
    renderUser();
    updateSendState();
    if (!empty) scrollToBottom(true);
  }

  function renderUser() {
    const n = (settings.name || '').trim();
    $('userName').textContent = n || 'Usuário';
    $('avatar').textContent = n ? n.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase() : '?';
    const ok = CFG.authMode !== 'user' || !!settings.token;
    $('sbTokenDot').className = 'dot ' + (ok ? 'ok' : 'missing');
    $('sbTokenText').textContent = CFG.authMode !== 'user' ? 'Configurações' : (ok ? 'Token configurado' : 'Informe seu token');
    $('tabTokenDot').className = 'dot ' + (ok ? 'ok' : 'missing');
  }

  function nearBottom() {
    return el.chat.scrollHeight - el.chat.scrollTop - el.chat.clientHeight < 120;
  }
  function scrollToBottom(force) {
    if (force || nearBottom()) el.chat.scrollTop = el.chat.scrollHeight;
  }

  // ---------------- Modelos ----------------
  function modelLabel(id) {
    const m = models.find((x) => x.id === id);
    return m ? m.name : (id || '');
  }

  function setModel(id, persist = true) {
    selectedModel = id;
    if (persist) store.set('model', id);
    el.modelName.textContent = modelLabel(id);
    renderModelMenu();
  }

  function renderModelMenu() {
    const featured = models.filter((m) => m.featured);
    const extra = models.filter((m) => !m.featured);
    const opt = (m) => `
      <button type="button" class="model-opt${m.id === selectedModel ? ' selected' : ''}" data-id="${esc(m.id)}" role="menuitemradio" aria-checked="${m.id === selectedModel}">
        <span class="mo-txt"><span class="mo-name">${esc(m.name)}</span>${m.desc ? `<span class="mo-desc">${esc(m.desc)}</span>` : ''}</span>
        <svg class="mo-check" viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>
      </button>`;
    let html = featured.map(opt).join('');
    if (extra.length) {
      const open = extra.some((m) => m.id === selectedModel);
      html += `<div class="mm-sep"></div>
        <button type="button" class="mm-more" id="mmMore"><span>Mais modelos</span><span>${open ? '▴' : '▾'}</span></button>
        <div class="mm-extra${open ? ' open' : ''}" id="mmExtra">${extra.map(opt).join('')}</div>`;
    }
    el.modelMenu.innerHTML = html || '<div class="conv-empty">Nenhum modelo configurado.</div>';
    el.modelMenu.querySelectorAll('.model-opt').forEach((b) =>
      b.addEventListener('click', () => {
        setModel(b.dataset.id, !currentAssistant());
        const c = current(); if (c) c.model = b.dataset.id;
        toggleModelMenu(false); el.input.focus();
      }));
    const more = $('mmMore');
    if (more) more.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const x = $('mmExtra'); x.classList.toggle('open');
      more.lastElementChild.textContent = x.classList.contains('open') ? '▴' : '▾';
    });
  }

  function toggleModelMenu(force) {
    const open = typeof force === 'boolean' ? force : !el.modelMenu.classList.contains('open');
    el.modelMenu.classList.toggle('open', open);
    el.modelBtn.setAttribute('aria-expanded', String(open));
  }

  function authHeaders() {
    const h = { 'anthropic-version': CFG.anthropicVersion };
    if (CFG.authMode === 'user') {
      h['x-api-key'] = settings.token;
      h['anthropic-dangerous-direct-browser-access'] = 'true';
    } else if (settings.accessCode) {
      h['x-access-code'] = settings.accessCode;
    }
    return h;
  }

  async function loadModels() {
    if (!CFG.fetchModelsFromApi) return;
    if (CFG.authMode === 'user' && !settings.token) return;
    try {
      const res = await fetch(apiBase() + '/v1/models?limit=100', { headers: authHeaders() });
      if (!res.ok) return;
      const json = await res.json();
      const apiList = (json.data || []).filter((d) => d && d.id);
      if (!apiList.length) return;
      const available = new Set(apiList.map((d) => d.id));
      const featured = (CFG.models || []).filter((m) => available.has(m.id)).map((m) => ({ ...m, featured: true }));
      const featuredIds = new Set(featured.map((m) => m.id));
      const extra = apiList
        .filter((d) => !featuredIds.has(d.id))
        .map((d) => ({ id: d.id, name: String(d.display_name || d.id).replace(/^Claude\s+/i, ''), desc: '', featured: false }));
      models = featured.length ? featured.concat(extra) : extra.map((m, i) => ({ ...m, featured: i < 4 }));
      if (!models.some((m) => m.id === selectedModel)) setModel(models[0].id);
      else setModel(selectedModel, false);
    } catch (e) {
      console.info('Não foi possível listar modelos pela API; usando a lista do config.js.', e);
    }
  }

  // ---------------- Anexos ----------------
  const readAs = (file, how) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    how === 'text' ? r.readAsText(file) : r.readAsDataURL(file);
  });

  async function addFiles(fileList) {
    for (const f of Array.from(fileList || [])) {
      if (pending.length >= LIMITS.files) { toast(`Máximo de ${LIMITS.files} anexos por mensagem.`); break; }
      try {
        if (IMAGE_TYPES.includes(f.type)) {
          if (f.size > LIMITS.image) { toast(`"${f.name}" passa de 5 MB.`); continue; }
          const url = await readAs(f, 'data');
          pending.push({ kind: 'image', name: f.name || 'imagem.png', type: f.type, size: f.size, data: url.split(',')[1] });
        } else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          if (f.size > LIMITS.pdf) { toast(`"${f.name}" passa de 30 MB.`); continue; }
          const url = await readAs(f, 'data');
          pending.push({ kind: 'pdf', name: f.name, type: 'application/pdf', size: f.size, data: url.split(',')[1] });
        } else if (f.type.startsWith('text/') || TEXT_EXT.test(f.name) || f.type === 'application/json') {
          if (f.size > LIMITS.text) { toast(`"${f.name}" passa de 1 MB.`); continue; }
          pending.push({ kind: 'text', name: f.name, type: f.type || 'text/plain', size: f.size, text: await readAs(f, 'text') });
        } else {
          toast(`Tipo não suportado: ${f.name}`);
        }
      } catch {
        toast(`Não foi possível ler "${f.name}".`);
      }
    }
    renderAttachments();
  }

  function renderAttachments() {
    el.attachList.innerHTML = '';
    pending.forEach((a, i) => el.attachList.appendChild(attachmentChip(a, true, i)));
    updateSendState();
  }

  // ---------------- API ----------------
  function userBlocks(m) {
    const blocks = [];
    for (const a of m.attachments || []) {
      if (a.kind === 'image' && a.data) {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: a.type, data: a.data } });
      } else if (a.kind === 'pdf' && a.data) {
        blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: a.data }, title: a.name });
      } else if (a.kind === 'text' && a.text != null) {
        blocks.push({ type: 'text', text: `<arquivo nome="${a.name}">\n${a.text}\n</arquivo>` });
      } else {
        blocks.push({ type: 'text', text: `[O anexo "${a.name}" foi enviado anteriormente, mas não está mais disponível.]` });
      }
    }
    if (m.content && m.content.trim()) blocks.push({ type: 'text', text: m.content });
    return blocks;
  }

  function buildApiMessages(msgs) {
    const out = [];
    for (const m of msgs) {
      let blocks;
      if (m.role === 'user') blocks = userBlocks(m);
      else if (m.content && m.content.trim()) blocks = [{ type: 'text', text: m.content }];
      else continue;
      if (!blocks.length) continue;
      const prev = out[out.length - 1];
      if (prev && prev.role === m.role) prev.content.push(...blocks);
      else out.push({ role: m.role, content: blocks });
    }
    while (out.length && out[0].role !== 'user') out.shift();
    // a última mensagem precisa ser do usuário
    while (out.length && out[out.length - 1].role !== 'user') out.pop();
    return out;
  }

  async function errorMessage(res) {
    let detail = '';
    try {
      const j = await res.json();
      detail = (j && j.error && (j.error.message || j.error.type)) || '';
    } catch { /* corpo não é JSON */ }
    const map = {
      400: 'Requisição inválida',
      401: CFG.authMode === 'user' ? 'Token inválido ou ausente. Revise o token nas Configurações.' : 'Acesso não autorizado. Verifique o código de acesso nas Configurações.',
      403: 'Acesso negado para este recurso ou modelo.',
      404: 'Modelo ou endpoint não encontrado.',
      413: 'A mensagem (ou os anexos) é grande demais.',
      429: 'Limite de uso atingido. Aguarde alguns instantes e tente de novo.',
      500: 'Erro interno no serviço de IA.',
      529: 'O serviço de IA está sobrecarregado. Tente novamente em instantes.'
    };
    const base = map[res.status] || `Erro ${res.status}`;
    return detail && !base.includes(detail) ? `${base} — ${detail}` : base;
  }

  async function streamInto(conv, asst, bodyEl) {
    const a = assistantOf(conv);
    const welcome = conv.messages.find((m) => m.welcome);
    const system = [
      CFG.systemPrompt,
      a && a.systemPrompt,
      welcome && `Você iniciou esta conversa enviando ao usuário a mensagem de boas-vindas abaixo. Continue a partir dela, sem repetir a saudação.\n<boas_vindas>\n${welcome.content}\n</boas_vindas>`,
      settings.customInstructions && `Instruções pessoais do usuário:\n${settings.customInstructions}`
    ].map((s) => (s || '').trim()).filter(Boolean).join('\n\n');
    const payload = {
      model: asst.model,
      max_tokens: Math.max(256, Number((a && a.maxTokens) || settings.maxTokens) || CFG.maxTokens),
      messages: buildApiMessages(conv.messages.slice(0, -1)),
      stream: true
    };
    if (system) payload.system = system;

    const res = await fetch(apiBase() + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(await errorMessage(res));
    if (!res.body) throw new Error('O navegador não suporta streaming.');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let scheduled = false;
    const paint = () => {
      scheduled = false;
      const stick = nearBottom();
      bodyEl.innerHTML = md(asst.content);
      enhance(bodyEl, false);
      const cur = document.createElement('span');
      cur.className = 'cursor-logo'; cur.innerHTML = ICON.logo;
      (bodyEl.lastElementChild && !bodyEl.lastElementChild.classList.contains('code-block') ? bodyEl.lastElementChild : bodyEl).appendChild(cur);
      if (stick) scrollToBottom(true);
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let idx;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) continue;
        let ev;
        try { ev = JSON.parse(data); } catch { continue; }
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
          asst.content += ev.delta.text;
          if (!scheduled) { scheduled = true; requestAnimationFrame(paint); }
        } else if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason) {
          asst.stopReason = ev.delta.stop_reason;
        } else if (ev.type === 'error') {
          throw new Error((ev.error && ev.error.message) || 'Erro durante a resposta.');
        }
      }
    }
  }

  async function generate(conv) {
    const asst = { role: 'assistant', content: '', model: selectedModel, streaming: true };
    conv.messages.push(asst);
    conv.model = selectedModel;
    renderAll();
    const node = el.messages.lastElementChild;
    const bodyEl = node.querySelector('.body');
    controller = new AbortController();
    setBusy(true);
    try {
      await streamInto(conv, asst, bodyEl);
    } catch (e) {
      if (e.name === 'AbortError') asst.stopped = true;
      else asst.error = (e && e.message) || 'Falha ao conectar ao serviço de IA.';
      if (e.name !== 'AbortError' && /Failed to fetch|NetworkError|Load failed/i.test(asst.error)) {
        asst.error = 'Não foi possível conectar à API. Verifique sua internet, a URL configurada e (no modo proxy) se o proxy está no ar.';
      }
    } finally {
      delete asst.streaming;
      controller = null;
      setBusy(false);
      conv.updatedAt = Date.now();
      saveConversations();
      if (currentId === conv.id) {
        const i = conv.messages.indexOf(asst);
        const fresh = renderMessage(asst, i, conv);
        if (node.isConnected) node.replaceWith(fresh);
        scrollToBottom(false);
      }
      renderConvList();
    }
  }

  function ensureAuth() {
    if (CFG.authMode === 'user' && !settings.token) {
      openSettings('Informe seu token da API Anthropic para começar a conversar.', 'token');
      return false;
    }
    return true;
  }

  async function send() {
    if (controller) return;
    const text = el.input.value.trim();
    if (!text && !pending.length) return;
    if (!ensureAuth()) return;
    if (!selectedModel) { toast('Selecione um modelo.'); return; }

    let conv = current();
    if (!conv) conv = newConversation();
    const atts = pending;
    conv.messages.push({ role: 'user', content: text, attachments: atts });
    if (conv.messages.filter((m) => m.role === 'user').length === 1) conv.title = makeTitle(text, atts);
    conv.updatedAt = Date.now();
    pending = [];
    el.input.value = '';
    autosize();
    renderAttachments();
    await generate(conv);
  }

  async function regenerate() {
    const conv = current();
    if (!conv || controller || !ensureAuth()) return;
    while (conv.messages.length && conv.messages[conv.messages.length - 1].role === 'assistant') conv.messages.pop();
    if (!conv.messages.length) return;
    await generate(conv);
  }

  function setBusy(b) {
    el.sendBtn.classList.toggle('busy', b);
    el.sendBtn.title = b ? 'Parar' : 'Enviar';
    el.sendBtn.setAttribute('aria-label', b ? 'Parar' : 'Enviar');
    updateSendState();
  }

  function updateSendState() {
    el.sendBtn.disabled = !controller && !el.input.value.trim() && !pending.length;
  }

  // ---------------- Configurações (abas) ----------------
  function maskToken(t) {
    return t && t.length > 14 ? `${t.slice(0, 10)}…${t.slice(-4)}` : (t ? '••••' : '');
  }

  function switchTab(name) {
    document.querySelectorAll('#settings .tab').forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('#settings .tab-panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
  }

  function renderTokenStatus() {
    const box = $('tokenStatus');
    const t = settings.token;
    box.innerHTML = t
      ? `<span class="dot ok"></span><div>Token configurado <small>${esc(maskToken(t))}</small></div>`
      : `<span class="dot missing"></span><div>Nenhum token configurado <small>Informe seu token pessoal para usar o chat.</small></div>`;
  }

  function showTestResult(kind, msg) {
    const r = $('testResult');
    r.hidden = !msg;
    r.className = 'test-result ' + (kind || '');
    r.textContent = msg || '';
  }

  async function testConnection() {
    const token = $('sToken').value.trim();
    const access = $('sAccess').value.trim();
    if (CFG.authMode === 'user' && !token) { showTestResult('fail', 'Cole seu token antes de testar.'); return; }
    if (CFG.authMode === 'user' && !/^sk-ant-/.test(token)) {
      showTestResult('fail', 'Esse texto não parece um token da Anthropic (deve começar com "sk-ant-").');
      return;
    }
    const btn = $('testToken');
    btn.disabled = true;
    showTestResult('wait', 'Testando conexão…');
    const headers = { 'anthropic-version': CFG.anthropicVersion };
    if (CFG.authMode === 'user') {
      headers['x-api-key'] = token;
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    } else if (access) headers['x-access-code'] = access;
    try {
      const res = await fetch(apiBase() + '/v1/models?limit=100', { headers });
      if (res.ok) {
        const j = await res.json().catch(() => ({}));
        const n = (j.data || []).length;
        showTestResult('ok', `✓ Conexão OK${n ? ` — ${n} modelo(s) disponível(is) para você` : ''}. Clique em Salvar.`);
      } else {
        showTestResult('fail', await errorMessage(res));
      }
    } catch {
      showTestResult('fail', 'Não foi possível conectar à API. Verifique sua internet ou se a rede da empresa bloqueia api.anthropic.com.');
    } finally {
      btn.disabled = false;
    }
  }

  function openSettings(alertMsg, tab) {
    $('sName').value = settings.name || '';
    $('sToken').value = settings.token || '';
    $('sToken').type = 'password';
    $('toggleToken').textContent = 'Mostrar';
    $('sAccess').value = settings.accessCode || '';
    $('sInstructions').value = settings.customInstructions || '';
    $('sMaxTokens').value = settings.maxTokens || CFG.maxTokens;
    $('tokenField').hidden = CFG.authMode !== 'user';
    $('accessField').hidden = CFG.authMode !== 'proxy';
    $('tabTokenLabel').textContent = CFG.authMode === 'proxy' ? 'Acesso' : 'Meu token';
    renderTokenStatus();
    showTestResult('', '');
    const al = $('settingsAlert');
    al.hidden = !alertMsg;
    al.textContent = alertMsg || '';
    switchTab(tab || (CFG.authMode === 'user' && !settings.token ? 'token' : 'geral'));
    el.settings.returnValue = '';
    if (typeof el.settings.showModal === 'function') el.settings.showModal();
    else el.settings.setAttribute('open', '');
    setTimeout(() => {
      const active = document.querySelector('#settings .tab.active');
      const target = active && active.dataset.tab === 'token'
        ? (CFG.authMode === 'user' ? $('sToken') : $('sAccess'))
        : $('sName');
      target.focus();
    }, 50);
  }

  document.querySelectorAll('#settings .tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  document.querySelectorAll('#settings [data-close]').forEach((b) => b.addEventListener('click', () => el.settings.close('cancel')));

  $('toggleToken').addEventListener('click', () => {
    const inp = $('sToken');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('toggleToken').textContent = show ? 'Ocultar' : 'Mostrar';
  });
  $('sToken').addEventListener('input', () => showTestResult('', ''));
  $('testToken').addEventListener('click', testConnection);

  $('removeToken').addEventListener('click', () => {
    if (!settings.token && !$('sToken').value) return;
    if (!confirm('Remover seu token deste navegador? Você precisará informá-lo de novo para usar o chat.')) return;
    settings.token = '';
    store.set('settings', settings);
    $('sToken').value = '';
    renderTokenStatus();
    showTestResult('', '');
    renderUser();
    models = (CFG.models || []).map((m) => ({ ...m, featured: true }));
    setModel(models.some((m) => m.id === selectedModel) ? selectedModel : (models[0] && models[0].id) || '', false);
    toast('Token removido');
  });

  el.settings.addEventListener('close', () => {
    if (el.settings.returnValue !== 'save') return;
    const tokenBefore = settings.token, accessBefore = settings.accessCode;
    settings = {
      name: $('sName').value.trim(),
      token: $('sToken').value.trim(),
      accessCode: $('sAccess').value.trim(),
      customInstructions: $('sInstructions').value.trim(),
      maxTokens: Math.min(64000, Math.max(256, parseInt($('sMaxTokens').value, 10) || CFG.maxTokens))
    };
    store.set('settings', settings);
    renderAll();
    toast('Configurações salvas');
    if (settings.token !== tokenBefore || settings.accessCode !== accessBefore) loadModels();
  });

  $('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(conversations.map(slimConversation), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `conversas-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  $('clearBtn').addEventListener('click', () => {
    if (!confirm('Apagar TODAS as conversas deste navegador? Essa ação não pode ser desfeita.')) return;
    conversations = [];
    currentId = null;
    saveConversations();
    el.settings.close();
    renderAll();
    toast('Conversas apagadas');
  });

  // ---------------- Sidebar ----------------
  const isMobile = () => window.matchMedia('(max-width: 860px)').matches;
  function closeSidebarMobile() { el.app.classList.remove('sb-open'); }

  $('collapseSidebar').addEventListener('click', () => {
    if (isMobile()) closeSidebarMobile();
    else { el.app.classList.add('sb-collapsed'); store.set('sbCollapsed', true); }
  });
  $('openSidebar').addEventListener('click', () => {
    if (isMobile()) el.app.classList.add('sb-open');
    else { el.app.classList.remove('sb-collapsed'); store.set('sbCollapsed', false); }
  });
  $('backdrop').addEventListener('click', closeSidebarMobile);
  $('newChat').addEventListener('click', startNew);
  $('newChatTop').addEventListener('click', startNew);
  $('openSettings').addEventListener('click', () => { closeSidebarMobile(); openSettings(); });

  // ---------------- Composer ----------------
  function autosize() {
    el.input.style.height = 'auto';
    el.input.style.height = Math.min(el.input.scrollHeight, window.innerHeight * 0.4) + 'px';
  }

  el.input.addEventListener('input', () => { autosize(); updateSendState(); });
  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isMobile()) {
      e.preventDefault();
      send();
    }
  });
  el.composer.addEventListener('submit', (e) => {
    e.preventDefault();
    if (controller) controller.abort();
    else send();
  });
  el.input.addEventListener('paste', (e) => {
    const files = Array.from(e.clipboardData && e.clipboardData.files || []);
    if (files.length) { e.preventDefault(); addFiles(files); }
  });

  el.attachBtn.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', () => { addFiles(el.fileInput.files); el.fileInput.value = ''; });

  // arrastar e soltar
  let dragDepth = 0;
  el.main.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
    dragDepth++; el.dropOverlay.classList.add('show');
  });
  el.main.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; el.dropOverlay.classList.remove('show'); } });
  el.main.addEventListener('dragover', (e) => e.preventDefault());
  el.main.addEventListener('drop', (e) => {
    e.preventDefault(); dragDepth = 0; el.dropOverlay.classList.remove('show');
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });

  // menu de modelos
  el.modelBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleModelMenu(); });
  document.addEventListener('click', (e) => { if (!el.modelPicker.contains(e.target)) toggleModelMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggleModelMenu(false);
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); startNew(); }
  });

  // ---------------- Inicialização ----------------
  function init() {
    if (CFG.accentColor) document.documentElement.style.setProperty('--accent', CFG.accentColor);
    if (PREVIEW) {
      const bar = document.createElement('div');
      bar.className = 'preview-bar';
      bar.innerHTML = 'Modo de teste: usando o rascunho do painel Admin (não publicado). <a href="admin.html">Voltar ao Admin</a> · <a href="index.html">Sair do teste</a>';
      document.body.prepend(bar);
      document.body.classList.add('has-preview-bar');
    }
    $('adminTab').hidden = !store.get('isAdmin', false);
    $('appName').textContent = CFG.appName;
    $('disclaimer').textContent = CFG.disclaimer || '';
    if (store.get('sbCollapsed', false) && !isMobile()) el.app.classList.add('sb-collapsed');
    if (!models.some((m) => m.id === selectedModel) && models.length) selectedModel = models[0].id;
    setModel(selectedModel, false);
    renderAll();
    loadModels();
    if (CFG.authMode === 'user' && !settings.token) setTimeout(() => openSettings('Bem-vindo! Cada usuário usa o próprio token da API. Informe o seu para começar.', 'token'), 300);
    else el.input.focus();
    const wanted = params.get('assistente');
    if (wanted && ASSISTANTS.some((a) => a.id === wanted)) startAssistant(wanted);
    // atualiza a saudação a cada 10 min
    setInterval(() => { el.greeting.textContent = greetingText(); }, 600000);
  }

  // marked/DOMPurify são "defer" e carregam antes deste script; ainda assim garantimos o DOM pronto
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
