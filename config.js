/*
 * =====================================================================
 *  CONFIGURAÇÃO DO CHAT — edite este arquivo antes de publicar
 * =====================================================================
 *
 *  ⚠️  NUNCA coloque a chave da API (sk-ant-...) neste arquivo.
 *      Ele fica público no GitHub/GitHub Pages. A Anthropic detecta
 *      chaves vazadas no GitHub e as revoga automaticamente.
 *
 *  Dois modos de autenticação:
 *
 *   authMode: "proxy"  (RECOMENDADO para funcionários)
 *      A chave fica guardada como segredo no proxy (pasta /proxy,
 *      Cloudflare Worker). O funcionário não vê a chave. Opcionalmente
 *      ele informa um "código de acesso" nas Configurações.
 *      → apiUrl = URL do seu Worker (ex.: https://chat-proxy.suaempresa.workers.dev)
 *
 *   authMode: "user"
 *      Cada usuário cola o próprio token nas Configurações do chat.
 *      O token fica só no navegador dele (localStorage).
 *      → apiUrl = "https://api.anthropic.com"
 */
window.APP_CONFIG = {
  // Nome exibido na barra lateral e no título da aba
  appName: "Assistente IA",

  // Cor de destaque (botão enviar, logo, links)
  accentColor: "#C96442",

  // "proxy" ou "user" (veja acima)
  authMode: "user",

  // Endpoint base. Direto na Anthropic ou a URL do seu proxy.
  apiUrl: "https://api.anthropic.com",

  // Modelos exibidos no seletor (os "principais").
  // Se fetchModelsFromApi = true, o chat também busca na API a lista de
  // modelos disponíveis na sua conta e mostra os demais em "Mais modelos".
  models: [
    { id: "claude-opus-5-5",   name: "Opus 5.5",   desc: "O mais capaz, para tarefas complexas" },
    { id: "claude-sonnet-5-5", name: "Sonnet 5.5", desc: "Equilíbrio entre inteligência e velocidade" },
    { id: "claude-haiku-5-5",  name: "Haiku 5.5",  desc: "O mais rápido, para o dia a dia" }
  ],
  defaultModel: "claude-sonnet-5-5",

  // Buscar lista de modelos da API (/v1/models). Use false para travar
  // a lista apenas nos modelos acima (controle de custo).
  fetchModelsFromApi: true,

  // Limite de tokens de saída por resposta
  maxTokens: 8192,

  // Instrução de sistema aplicada a todas as conversas
  systemPrompt:
    "Você é o assistente de IA interno da empresa. Responda sempre em português do Brasil, " +
    "de forma clara e objetiva. Use Markdown quando ajudar na leitura (listas, tabelas, código). " +
    "Não invente informações; se não souber, diga que não sabe.",

  // Texto do rodapé abaixo da caixa de mensagem
  disclaimer: "A IA pode cometer erros. Confira informações importantes antes de usá-las.",

  // Versão da API da Anthropic
  anthropicVersion: "2023-06-01",

  // Repositório onde o painel Admin (admin.html) publica os assistentes
  github: { owner: "perissatto", repo: "ai4all", branch: "main", path: "assistants.js" },

  // Prefixo das chaves no localStorage (mude se hospedar 2 chats no mesmo domínio)
  storagePrefix: "assistente-ia"
};
