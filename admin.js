/* ================================================================
   Painel Admin — criação e publicação dos assistentes
   Rascunho fica no localStorage; "Publicar" grava assistants.js
   no repositório via API do GitHub (token fine-grained do admin).
   ================================================================ */
(() => {
  'use strict';

  const CFG = Object.assign({ appName: 'Assistente IA', accentColor: '', storagePrefix: 'assistente-ia', models: [], github: {} },
    window.APP_CONFIG || {});
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const store = {
    key: (k) => CFG.storagePrefix + ':' + k,
    get(k, d) { try { const v = localStorage.getItem(this.key(k)); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(this.key(k), JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(this.key(k)); } catch { /* ignore */ } }
  };
  const EMOJIS = ['🤖', '✉️', '🧩', '🛠️', '📊', '📄', '⚖️', '🛡️', '💳', '🏦', '📈', '🧾', '🗂️', '💡', '🎯', '📣', '🧑‍💼', '🔍', '📝', '🧠'];

  // ---------------- Estado ----------------
  const FIELDS = ['id', 'name', 'icon', 'description', 'model', 'lockModel', 'maxTokens', 'systemPrompt', 'welcome', 'starters'];
  function normalize(a) {
    const o = {};
    o.id = String(a.id || '').trim();
    o.name = String(a.name || '').trim();
    o.icon = String(a.icon || '').trim();
    o.description = String(a.description || '').trim();
    o.model = String(a.model || '').trim();
    o.lockModel = !!a.lockModel;
    o.maxTokens = a.maxTokens ? Math.max(256, parseInt(a.maxTokens, 10) || 0) : undefined;
    o.systemPrompt = String(a.systemPrompt || '').trim();
    o.welcome = String(a.welcome || '').trim();
    o.starters = (Array.isArray(a.starters) ? a.starters : []).map((s) => String(s).trim()).filter(Boolean);
    // remove opcionais vazios
    if (!o.description) delete o.description;
    if (!o.icon) delete o.icon;
    if (!o.maxTokens) delete o.maxTokens;
    if (!o.welcome) delete o.welcome;
    if (!o.starters.length) delete o.starters;
    return o;
  }
  const snapshot = (arr) => JSON.stringify(arr.map(normalize));

  const SITE = clone(Array.isArray(window.APP_ASSISTANTS) ? window.APP_ASSISTANTS : []);
  // depois de publicar, o site pode levar ~1 min para refletir; usamos o último publicado como base
  const lastPub = store.get('assistantsPublished', null);
  const baseline = () => {
    const lp = store.get('assistantsPublished', null);
    return lp && Date.now() - lp.at < 15 * 60 * 1000 ? lp.json : snapshot(SITE);
  };

  let list = store.get('assistantsDraft', null) || clone(lastPub && Date.now() - lastPub.at < 15 * 60 * 1000 ? JSON.parse(lastPub.json) : SITE);
  let sel = list.length ? 0 : -1;
  let gh = Object.assign({ owner: '', repo: '', branch: 'main', path: 'assistants.js', token: '' }, CFG.github || {}, store.get('adminGithub', {}));
  store.set('isAdmin', true);

  // ---------------- Utilidades ----------------
  function toast(msg, ms = 2800) {
    const t = $('toast'); t.innerHTML = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
  }
  function slug(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  }
  function md(text) {
    if (window.marked && window.DOMPurify) {
      try { return DOMPurify.sanitize(marked.parse(text || '')); } catch { /* fallback */ }
    }
    return '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>';
  }
  const personalize = (t, n) => String(t || '').replace(/(,\s*)?\{nome\}/g, (m, c) => (n ? (c || '') + n : ''));

  function errorsOf(a, idx) {
    const e = [];
    if (!String(a.name || '').trim()) e.push('Informe o nome.');
    const id = String(a.id || '').trim();
    if (!id) e.push('Informe o identificador (id).');
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) e.push('O id deve ter só letras minúsculas, números e hífen.');
    else if (list.some((x, i) => i !== idx && String(x.id || '').trim() === id)) e.push(`O id "${id}" já é usado por outro assistente.`);
    if (!String(a.model || '').trim()) e.push('Escolha o modelo.');
    if (!String(a.systemPrompt || '').trim()) e.push('Escreva as instruções (prompt do sistema).');
    return e;
  }

  // ---------------- Persistência / status ----------------
  function isDirty() { return snapshot(list) !== baseline(); }
  function persist() {
    store.set('assistantsDraft', list);
    updateStatus();
  }
  function updateStatus() {
    const pill = $('statusPill');
    if (isDirty()) { pill.className = 'status-pill dirty'; pill.textContent = '● Alterações não publicadas'; }
    else { pill.className = 'status-pill ok'; pill.textContent = '✓ Igual ao publicado'; }
    $('countLabel').textContent = `(${list.length})`;
    $('ghDot').className = 'dot ' + (gh.token ? 'ok' : 'missing');
  }

  // ---------------- Lista ----------------
  function renderList() {
    const box = $('asstList');
    box.innerHTML = '';
    list.forEach((a, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'adm-item' + (i === sel ? ' active' : '');
      const bad = errorsOf(a, i).length > 0;
      b.innerHTML = `<span class="ai-icon">${esc(a.icon || '🤖')}</span>
        <span class="ai-txt"><span class="ai-name">${esc(a.name || 'Sem nome')}</span>
        <span class="ai-sub">${esc(a.model || 'sem modelo')}${a.lockModel ? ' · 🔒' : ''}</span></span>
        ${bad ? '<span class="warn" title="Há campos a corrigir">⚠</span>' : ''}`;
      b.addEventListener('click', () => { sel = i; renderAll(); });
      box.appendChild(b);
    });
    $('emptyState').hidden = list.length > 0;
    $('form').hidden = list.length === 0;
  }

  // ---------------- Editor ----------------
  const F = {
    icon: $('fIcon'), name: $('fName'), description: $('fDesc'), id: $('fId'), model: $('fModel'),
    maxTokens: $('fMaxTokens'), lockModel: $('fLock'), systemPrompt: $('fPrompt'), welcome: $('fWelcome')
  };

  function fillForm() {
    const a = list[sel];
    if (!a) return;
    F.icon.value = a.icon || '';
    F.name.value = a.name || '';
    F.description.value = a.description || '';
    F.id.value = a.id || '';
    F.model.value = a.model || '';
    F.maxTokens.value = a.maxTokens || '';
    F.lockModel.checked = !!a.lockModel;
    F.systemPrompt.value = a.systemPrompt || '';
    F.welcome.value = a.welcome || '';
    renderStarters();
    refreshDerived();
  }

  function refreshDerived() {
    const a = list[sel];
    if (!a) return;
    $('edIcon').textContent = a.icon || '🤖';
    $('edName').textContent = a.name || 'Sem nome';
    $('promptCount').textContent = (a.systemPrompt || '').length.toLocaleString('pt-BR');
    const sample = 'Maria';
    $('welcomePreview').innerHTML = a.welcome
      ? md(personalize(a.welcome, sample))
      : '<p class="muted"><em>Sem mensagem de boas-vindas: a conversa começa vazia.</em></p>';
    const sp = $('startersPreview');
    sp.innerHTML = '';
    (a.starters || []).filter((s) => String(s).trim()).forEach((s) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = s; sp.appendChild(b);
    });
    const errs = errorsOf(a, sel);
    const box = $('errors');
    box.hidden = !errs.length || !a._touched;
    box.innerHTML = errs.length ? `<strong>Corrija antes de publicar:</strong><ul>${errs.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : '';
    $('upBtn').disabled = sel <= 0;
    $('downBtn').disabled = sel >= list.length - 1;
  }

  function bind(field, key, transform) {
    field.addEventListener('input', () => {
      const a = list[sel]; if (!a) return;
      const oldName = a.name;
      a[key] = transform ? transform(field) : field.value;
      a._touched = true;
      if (key === 'name' && (!a.id || a.id === slug(oldName))) { a.id = slug(a.name); F.id.value = a.id; }
      persist(); refreshDerived(); renderList();
    });
  }
  bind(F.icon, 'icon');
  bind(F.name, 'name');
  bind(F.description, 'description');
  bind(F.id, 'id', (f) => { const v = f.value.toLowerCase().replace(/\s+/g, '-'); f.value = v; return v; });
  bind(F.model, 'model', (f) => f.value.trim());
  bind(F.maxTokens, 'maxTokens', (f) => (f.value ? parseInt(f.value, 10) : undefined));
  F.lockModel.addEventListener('change', () => { const a = list[sel]; if (!a) return; a.lockModel = F.lockModel.checked; persist(); renderList(); });
  bind(F.systemPrompt, 'systemPrompt');
  bind(F.welcome, 'welcome');

  // emojis rápidos
  EMOJIS.forEach((e) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = e; b.title = 'Usar ' + e;
    b.addEventListener('click', () => { F.icon.value = e; F.icon.dispatchEvent(new Event('input')); });
    $('emojiRow').appendChild(b);
  });

  // sugestões
  function renderStarters() {
    const a = list[sel];
    const box = $('startersEdit');
    box.innerHTML = '';
    (a.starters || []).forEach((s, i) => {
      const row = document.createElement('div');
      row.className = 'starter-row';
      row.innerHTML = `<input type="text" maxlength="90" placeholder="Ex.: O Teams não abre"><button type="button" class="icon-btn" title="Remover">✕</button>`;
      const inp = row.querySelector('input');
      inp.value = s;
      inp.addEventListener('input', () => { a.starters[i] = inp.value; persist(); refreshDerived(); });
      row.querySelector('button').addEventListener('click', () => { a.starters.splice(i, 1); persist(); renderStarters(); refreshDerived(); });
      box.appendChild(row);
    });
  }
  $('addStarter').addEventListener('click', () => {
    const a = list[sel]; if (!a) return;
    a.starters = a.starters || [];
    if (a.starters.length >= 6) { toast('Use no máximo 6 sugestões.'); return; }
    a.starters.push('');
    persist(); renderStarters();
    const inputs = $('startersEdit').querySelectorAll('input');
    inputs[inputs.length - 1].focus();
  });

  // ---------------- Ações da lista ----------------
  function create() {
    const defModel = CFG.defaultModel || (CFG.models[0] && CFG.models[0].id) || '';
    list.push({ id: '', name: 'Novo assistente', icon: '🤖', description: '', model: defModel, lockModel: false, systemPrompt: '', welcome: 'Olá, {nome}! Como posso ajudar?', starters: [] });
    sel = list.length - 1;
    list[sel].id = uniqueId(slug('novo-assistente'));
    persist(); renderAll();
    F.name.focus(); F.name.select();
  }
  function uniqueId(base) {
    let id = base || 'assistente', n = 2;
    while (list.some((a) => a.id === id)) id = `${base}-${n++}`;
    return id;
  }
  $('newBtn').addEventListener('click', create);
  $('newBtn2').addEventListener('click', create);
  $('dupBtn').addEventListener('click', () => {
    const a = clone(list[sel]);
    a.name = a.name + ' (cópia)';
    a.id = uniqueId(a.id + '-copia');
    list.splice(sel + 1, 0, a); sel++;
    persist(); renderAll();
  });
  $('delBtn').addEventListener('click', () => {
    const a = list[sel];
    if (!confirm(`Excluir o assistente "${a.name}"?\nEle só some para os usuários depois que você publicar.`)) return;
    list.splice(sel, 1);
    sel = Math.min(sel, list.length - 1);
    persist(); renderAll();
  });
  function move(d) {
    const j = sel + d;
    if (j < 0 || j >= list.length) return;
    [list[sel], list[j]] = [list[j], list[sel]];
    sel = j; persist(); renderAll();
  }
  $('upBtn').addEventListener('click', () => move(-1));
  $('downBtn').addEventListener('click', () => move(1));

  // ---------------- Modelos (datalist) ----------------
  function fillModels() {
    const ids = new Map();
    (CFG.models || []).forEach((m) => ids.set(m.id, m.name));
    list.forEach((a) => { if (a.model && !ids.has(a.model)) ids.set(a.model, a.model); });
    $('modelList').innerHTML = [...ids].map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('');
  }

  // ---------------- Arquivo ----------------
  function buildFile() {
    const now = new Date().toLocaleString('pt-BR');
    const header = `/*
 * =====================================================================
 *  ASSISTENTES PRÉ-CONFIGURADOS
 * =====================================================================
 *  Gerado pelo painel Admin (admin.html) em ${now}.
 *  Prefira editar pelo painel: ao publicar, ele sobrescreve este arquivo.
 *
 *  Campos: id, name, icon, description, model, lockModel, maxTokens,
 *          systemPrompt, welcome ({nome} = primeiro nome), starters
 */
`;
    return header + 'window.APP_ASSISTANTS = ' + JSON.stringify(list.map(normalize), null, 2) + ';\n';
  }

  function validateAll() {
    for (let i = 0; i < list.length; i++) {
      const e = errorsOf(list[i], i);
      if (e.length) {
        sel = i; list[i]._touched = true;
        switchTab('assistentes'); renderAll();
        toast(`Corrija o assistente "${esc(list[i].name || 'Sem nome')}" antes de continuar.`);
        return false;
      }
    }
    return true;
  }

  $('downloadBtn').addEventListener('click', () => {
    if (!validateAll()) return;
    const blob = new Blob([buildFile()], { type: 'text/javascript' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'assistants.js'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async () => {
    const f = $('importFile').files[0];
    $('importFile').value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const arr = Array.isArray(data) ? data : data.assistants;
      if (!Array.isArray(arr)) throw new Error('formato');
      if (!confirm(`Substituir o rascunho atual por ${arr.length} assistente(s) do arquivo?`)) return;
      list = arr.filter((a) => a && typeof a === 'object').map((a) => Object.assign({}, a));
      sel = list.length ? 0 : -1;
      persist(); renderAll(); toast('Importado. Revise e publique.');
    } catch {
      toast('Arquivo inválido. Use um JSON com a lista de assistentes.');
    }
  });
  $('discardBtn').addEventListener('click', () => {
    if (!confirm('Descartar o rascunho e voltar para a versão publicada no site?')) return;
    store.del('assistantsDraft');
    list = clone(SITE); sel = list.length ? 0 : -1;
    store.del('assistantsPublished');
    renderAll(); toast('Rascunho descartado.');
  });

  // ---------------- Testar no chat ----------------
  $('previewBtn').addEventListener('click', () => {
    if (!validateAll()) return;
    store.set('assistantsDraft', list);
    const id = list[sel] ? list[sel].id : '';
    window.open(`index.html?preview=1${id ? '&assistente=' + encodeURIComponent(id) : ''}`, '_blank');
  });

  // ---------------- GitHub ----------------
  const G = { owner: $('gOwner'), repo: $('gRepo'), branch: $('gBranch'), path: $('gPath'), token: $('gToken') };
  function fillGh() {
    G.owner.value = gh.owner || ''; G.repo.value = gh.repo || ''; G.branch.value = gh.branch || 'main';
    G.path.value = gh.path || 'assistants.js'; G.token.value = gh.token || '';
  }
  function readGh() {
    gh = {
      owner: G.owner.value.trim(), repo: G.repo.value.trim(), branch: G.branch.value.trim() || 'main',
      path: G.path.value.trim().replace(/^\/+/, '') || 'assistants.js', token: G.token.value.trim()
    };
    store.set('adminGithub', gh);
    updateStatus();
  }
  function ghResult(kind, msg) {
    const r = $('gResult'); r.hidden = !msg; r.className = 'test-result ' + (kind || ''); r.innerHTML = msg || '';
  }
  function ghApi(path, opts = {}) {
    return fetch(`https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}${path}`, {
      ...opts,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${gh.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {})
      }
    });
  }
  async function ghError(res) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch { /* ignore */ }
    const map = {
      401: 'Token do GitHub inválido ou expirado.',
      403: 'O token não tem permissão de escrita (Contents: Read and write) neste repositório.',
      404: 'Repositório, branch ou arquivo não encontrado — ou o token não tem acesso a este repositório.',
      409: 'Conflito: o arquivo mudou no GitHub. Tente publicar de novo.',
      422: 'O GitHub recusou os dados enviados.'
    };
    return (map[res.status] || `Erro ${res.status} no GitHub.`) + (msg ? ` (${msg})` : '');
  }
  const contentsPath = () => '/contents/' + gh.path.split('/').map(encodeURIComponent).join('/');

  $('gToggle').addEventListener('click', () => {
    const show = G.token.type === 'password';
    G.token.type = show ? 'text' : 'password';
    $('gToggle').textContent = show ? 'Ocultar' : 'Mostrar';
  });
  $('gForget').addEventListener('click', () => { G.token.value = ''; readGh(); ghResult('', ''); toast('Token esquecido neste navegador.'); });
  $('gSave').addEventListener('click', async () => {
    readGh();
    if (!gh.owner || !gh.repo || !gh.token) { ghResult('fail', 'Preencha dono, repositório e token.'); return; }
    ghResult('wait', 'Testando acesso…');
    try {
      const res = await ghApi('');
      if (!res.ok) { ghResult('fail', await ghError(res)); return; }
      const repo = await res.json();
      const canPush = repo.permissions ? repo.permissions.push : true;
      ghResult(canPush ? 'ok' : 'fail', canPush
        ? `✓ Acesso OK ao repositório <strong>${esc(repo.full_name)}</strong>. Você já pode publicar.`
        : 'O token lê o repositório, mas não tem permissão de escrita.');
    } catch {
      ghResult('fail', 'Não foi possível conectar à API do GitHub.');
    }
  });

  function b64utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  async function publish() {
    if (!validateAll()) return;
    if (!gh.token || !gh.owner || !gh.repo) {
      switchTab('publicacao');
      ghResult('fail', 'Configure o repositório e o token do GitHub para publicar.');
      G.token.focus();
      return;
    }
    if (!isDirty() && !confirm('Não há alterações em relação ao publicado. Publicar mesmo assim?')) return;
    const msg = prompt('Descrição da alteração (vai para o histórico do GitHub):', 'Atualiza assistentes pelo painel Admin');
    if (msg === null) return;
    const btn = $('publishBtn');
    btn.disabled = true; btn.textContent = 'Publicando…';
    try {
      let sha;
      const cur = await ghApi(`${contentsPath()}?ref=${encodeURIComponent(gh.branch)}`);
      if (cur.ok) sha = (await cur.json()).sha;
      else if (cur.status !== 404) throw new Error(await ghError(cur));
      const res = await ghApi(contentsPath(), {
        method: 'PUT',
        body: JSON.stringify({ message: msg || 'Atualiza assistentes', content: b64utf8(buildFile()), branch: gh.branch, ...(sha ? { sha } : {}) })
      });
      if (!res.ok) throw new Error(await ghError(res));
      const out = await res.json();
      store.set('assistantsPublished', { json: snapshot(list), at: Date.now() });
      list.forEach((a) => { delete a._touched; });
      persist();
      const url = out.commit && out.commit.html_url;
      toast(`✓ Publicado! O chat atualiza em 1–2 minutos.${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline">Ver commit</a>` : ''}`, 7000);
    } catch (e) {
      toast(esc(e.message || 'Falha ao publicar.'), 7000);
    } finally {
      btn.disabled = false; btn.textContent = 'Publicar';
    }
  }
  $('publishBtn').addEventListener('click', publish);

  // ---------------- Abas ----------------
  function switchTab(name) {
    document.querySelectorAll('.adm-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.adm-panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
  }
  document.querySelectorAll('.adm-tabs .tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  // ---------------- Inicialização ----------------
  function renderAll() {
    fillModels();
    renderList();
    if (sel >= 0) fillForm();
    updateStatus();
  }

  function init() {
    if (CFG.accentColor) document.documentElement.style.setProperty('--accent', CFG.accentColor);
    $('appName').textContent = CFG.appName;
    const setTopH = () => document.documentElement.style.setProperty('--adm-top-h', document.querySelector('.adm-top').offsetHeight + 'px');
    setTopH(); window.addEventListener('resize', setTopH);
    fillGh();
    renderAll();
    if (!gh.token) ghResult('', '');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
