# Assistente IA — chat interno com a API do Claude

Interface de chat no estilo do Claude, 100% estática (HTML + CSS + JS), para disponibilizar aos funcionários via **GitHub Pages**.

## Funcionalidades

- **Assistentes pré-configurados** (`assistants.js`): prompt, modelo (opcionalmente travado), mensagem de boas-vindas e sugestões de perguntas
- Seletor de modelo (Opus, Sonnet, Haiku) com "Mais modelos" carregados da API
- Respostas em **streaming**, com Markdown, tabelas e blocos de código com destaque e botão Copiar
- Histórico de conversas na barra lateral (salvo no navegador de cada usuário)
- Anexos: imagens, PDF e arquivos de texto (botão +, colar ou arrastar e soltar)
- Parar geração, gerar novamente, copiar resposta
- Aba **Meu token**: cada usuário informa o próprio token da API, testa a conexão, mostra/oculta e remove (fica só no navegador dele)
- Instruções personalizadas por usuário, tema claro/escuro automático e layout responsivo (celular)
- Exportar e apagar conversas

## Estrutura

```
index.html      → página
styles.css      → visual
app.js          → lógica (streaming, histórico, anexos)
assistants.js   → 🤖 ASSISTENTES pré-configurados (gerado pelo painel Admin)
admin.html/js/css → 🛡️ PAINEL ADMIN para criar e publicar assistentes
config.js       → ⚙️ CONFIGURAÇÃO (nome, cor, modelos, prompt de sistema, modo de autenticação)
proxy/          → Cloudflare Worker opcional que guarda a chave da API
```

## ⚠️ Segurança da chave da API — leia antes de publicar

**Nunca** coloque a chave `sk-ant-...` em `config.js` ou em qualquer arquivo do repositório. O GitHub Pages é público, e a Anthropic revoga automaticamente chaves encontradas no GitHub.

Há dois modos (em `config.js` → `authMode`):

| Modo | Como funciona | Quando usar |
|---|---|---|
| `"proxy"` | A chave fica como segredo num Cloudflare Worker (`/proxy`). O funcionário só vê o chat. | Distribuir para funcionários |
| `"user"` **(padrão)** | Cada usuário informa o próprio token na aba **Configurações → Meu token**; fica só no navegador dele. Na primeira visita a aba abre sozinha. | Cada funcionário com a própria chave |

> No modo `user`, quem tem o token consegue usá-lo fora do chat. Não distribua a chave da empresa assim.

## Publicar no GitHub Pages

1. Crie um repositório (ex.: `chat-ia`) e envie estes arquivos:
   ```bash
   git init && git add . && git commit -m "Chat IA"
   git branch -M main
   git remote add origin https://github.com/perissatto/ai4all.git
   git push -u origin main
   ```
2. No GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `(root)`** → Save.
3. Em ~1 minuto o chat estará em `https://perissatto.github.io/ai4all/`.

> Repositório privado com Pages exige plano pago do GitHub (Pro/Team/Enterprise). O conteúdo do site continua acessível a quem tiver o link — por isso a proteção real fica no proxy.

## Publicar o proxy (Cloudflare Workers — plano gratuito atende)

```bash
cd proxy
npm install -g wrangler        # ou use npx
wrangler login
# edite ALLOWED_ORIGINS em wrangler.toml com a URL do seu GitHub Pages
wrangler secret put ANTHROPIC_API_KEY   # cole a chave sk-ant-...
wrangler secret put ACCESS_CODE         # opcional: código para os funcionários
wrangler deploy
```

Depois, em `config.js`:

```js
authMode: "proxy",
apiUrl: "https://chat-ia-proxy.SEU-SUBDOMINIO.workers.dev",
```

O proxy também permite limitar modelos (`ALLOWED_MODELS`) e o teto de tokens (`MAX_TOKENS_CAP`) para controlar custo.

### Login corporativo (recomendado)

O código de acesso é compartilhado. Para exigir login com a conta da empresa (Microsoft Entra ID / M365), coloque o Worker (e, se quiser, o próprio site via domínio próprio na Cloudflare) atrás do **Cloudflare Access (Zero Trust)**, que é gratuito até 50 usuários. Assim só funcionários autenticados conseguem chamar a API.

## Assistentes (`assistants.js`)

Cada assistente aparece na barra lateral e em cards na tela inicial. Ao clicar, o usuário já recebe a mensagem de boas-vindas e conversa dentro do contexto definido.

```js
{
  id: "suporte-n1",                 // único; não mude depois de publicar
  name: "Suporte Técnico N1",
  icon: "🛠️",
  description: "Ajuda a diagnosticar problemas comuns de TI",
  model: "claude-haiku-5-5",
  lockModel: true,                  // usuário não troca o modelo
  maxTokens: 4096,                  // opcional
  systemPrompt: `Você é um atendente de suporte N1...`,
  welcome: `Oi, {nome}! Qual problema você está enfrentando?`,  // {nome} = primeiro nome do usuário
  starters: ["O Teams não abre", "Não consigo imprimir"]        // opcional
}
```

O prompt de cada assistente é somado ao `systemPrompt` geral do `config.js` e às instruções pessoais do usuário. O modelo também recebe a mensagem de boas-vindas como contexto, para continuar a conversa a partir dela. Um assistente aberto e não usado não fica no histórico.

### Painel Admin (`admin.html`)

Acesse `https://SEU-USUARIO.github.io/ai4all/admin.html` para gerenciar os assistentes sem editar código:

- **Assistentes:** criar, editar, duplicar, reordenar e excluir; escolher ícone, modelo, travar modelo, prompt, boas-vindas (com pré-visualização) e sugestões. Erros são apontados antes de publicar.
- **Testar no chat:** abre o chat em *modo de teste* usando o rascunho, sem afetar os usuários.
- **Publicar:** grava `assistants.js` no repositório pela API do GitHub. O chat atualiza para todos em 1–2 minutos.
- **Publicação:** configure o repositório e um **token fine-grained do GitHub** com acesso apenas a este repositório e permissão *Contents: Read and write*. O token fica só no seu navegador.

O rascunho fica salvo no navegador até você publicar. Quem abrir `admin.html` sem o token consegue no máximo ver a tela — não altera nada. Depois que você abre o painel uma vez, aparece também uma aba **Admin** nas Configurações do chat, com o atalho.

Também é possível editar `assistants.js` à mão e fazer commit; o painel passa a usar a versão publicada.

## Personalização (`config.js`)

- `appName`, `accentColor`, `disclaimer` — identidade visual
- `models`, `defaultModel` — modelos principais do seletor
- `fetchModelsFromApi` — `false` trava a lista apenas nos modelos do config
- `systemPrompt` — instrução padrão aplicada a todas as conversas (tom, idioma, regras da empresa)
- `maxTokens` — tamanho máximo das respostas

## Observações

- O histórico fica no `localStorage` de cada navegador; não há banco de dados. Imagens e PDFs anexados não são salvos no histórico (só o nome), para não estourar o armazenamento.
- No celular, Enter quebra linha; use o botão de enviar. No computador, Enter envia e Shift+Enter quebra linha.
- Atalho: `Ctrl/Cmd + Shift + O` abre uma nova conversa.
- Uso da API é cobrado por token na conta da Anthropic — acompanhe em console.anthropic.com e defina limites de gasto.
