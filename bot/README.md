# 🐟 Caman — @ambitionvegetabot

AI chatbot cho Cá Mặn Đau Lưng. Cloudflare Worker + Claude Code (GitHub Actions) + OpenAI for voice and images.

Private bot: only the Telegram accounts listed in the `ALLOWED_CHAT_IDS` secret.

## Features

| Command | Handler | Model |
|---|---|---|
| Free text | Claude Code reads the repo (whole digest store) and the web, answers in about a minute (`chat.yml`) | Claude Code, owner's plan |
| `/start` `/help` | Menu | — |
| `/digest` | Latest daily card | — |
| `/topic <name>` | Filter 7 days by topic | — |
| `/week` | Latest weekly card | — |
| `/month` | Latest monthly card | — |
| `/img <prompt>` | Same chat: draw a picture | Claude Code + gpt-image-2.6-flare (`.github/chat_image.py`) |
| `/sua <request>` | Edit this repo on a side branch (`edit.yml`) | Claude Code, owner's plan |
| `/duyet <code>` | Test and merge that branch into `main` | — |
| `/model [name] [effort]` | Show or set the Claude model chat and `/sua` use, shared by both users (KV `edit_model`, default Opus 5.6 medium) | — |
| `/nha` | Household notes and reminders of this chat (`src/home.ts`, KV `notes:<chat>` and `reminders`) | — |
| `/nhantin` | Morning and evening digests and cron alerts go to this group; in a private chat: back to private messages | — |
| `/doan [number\|thua]` | Guess a number from 1 to 9, one game per chat (KV, 24h TTL); `thua` gives up | — |
| `/clear` | Wipe history | — |
| Voice message | STT → chat | OpenAI whisper-1 |
| Photo | Same chat; caption is the question, or how to change the photo | Claude Code |
| Bare URL | Same chat: read + summarize | Claude Code |

Rate limit: 60 msg/hour/user (KV counter).
Memory: last 10 turns per chat (a group shares one), 1 day TTL.
Long replies (digest/week/month/chat) are auto-split at Telegram's 4096-char limit.
All outbound HTTP calls (OpenAI/GitHub/Telegram) use a timeout so the Worker never hangs.

## Setup (one time)

### 1. Create bot on Telegram

1. Chat với [@BotFather](https://t.me/BotFather) → `/newbot` → username `ambitionvegetabot`
2. Copy bot token → dùng bước 4
3. The `/` menu comes from `bot/commands.json`, set on every deploy

### 2. Install wrangler + login

```bash
cd bot
npm install
npx wrangler login
```

### 3. Create KV namespace

```bash
npx wrangler kv namespace create STATE
```

Copy the `id` output. This repo is **public**, so `wrangler.toml` only commits a
`REPLACE_WITH_KV_NAMESPACE_ID` placeholder — do NOT commit the real id.

- **Local dev/deploy**: temporarily paste the real id into `wrangler.toml`
  field `id`, test, then revert (`git checkout -- wrangler.toml`) before
  committing anything else.
- **CI deploy**: set a GitHub repo secret `CF_KV_NAMESPACE_ID` with the real
  id — the workflow substitutes it into `wrangler.toml` at deploy time (see
  `.github/workflows/deploy-bot.yml`).

### 4. Set secrets

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET   # any random string, e.g. openssl rand -hex 16
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put ALLOWED_CHAT_IDS          # comma-separated whitelist chat IDs, e.g. "111111111,222222222"
npx wrangler secret put GH_DISPATCH_TOKEN         # optional — see "Cron trigger" section below
```

`ALLOWED_CHAT_IDS` used to live in `wrangler.toml` `[vars]` (safe when the
repo was private). Since the repo is now public, it's a secret instead so
real user chat IDs aren't committed.

### 5. Deploy

```bash
npx wrangler deploy
```

Output: `https://caman-bot.<account>.workers.dev`

### 6. Register Telegram webhook

Replace `<TOKEN>`, `<SECRET>`, and `<WORKER_URL>`:

```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=<WORKER_URL>/webhook&secret_token=<SECRET>&drop_pending_updates=true"
```

Verify:
```bash
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

### 7. Test

Message the bot on Telegram:
- `/start` → welcome
- `/digest` → today's card
- "AI có tin gì mới?" → 👀 on your message, then Claude's answer in about a minute
- Send a URL → summarize
- Send voice → STT + reply

## Cron trigger (Kiểu A — Worker wakes GitHub Actions)

`wrangler.toml` `[triggers]` fires the Worker's `scheduled()` handler at
`0 2 * * *` (9h VN) and `0 15 * * *` (22h VN). It runs `runCron()`
(`src/cron-runner.ts`):

1. `planDispatch()` picks inputs from the VN calendar date: `run_mode`
   morning/evening, plus `run_weekly=true` on Sunday and `run_monthly=true`
   on the 1st — so weekly/monthly also run on time instead of waiting for
   GitHub's late native schedule.
2. `dispatchWorkflow()` POSTs `workflow_dispatch` to `morning.yml`.
3. `ensureWebhook()`: if Telegram's webhook no longer points at
   `${WORKER_URL}/webhook`, re-register it (a failed `setWebhook` during a
   deploy once left the bot with no webhook at all).
4. Evening only: watchdog fetches `cards.json` and checks today's morning card
   exists and has items.
5. Any problem (dispatch non-204, network error, missing token, token expiring
   within 14 days, webhook drift, morning card missing/empty) → Telegram alert
   to the owner (first id in `ALLOWED_CHAT_IDS`).

Why the Worker is the real clock: GitHub Actions `schedule:` runs 3-5h late
at these hours (measured Oct 2026). It stays in `morning.yml` as a backup;
the morning card guard and the Sunday weekly guard make the late duplicate a
no-op.

### GH_DISPATCH_TOKEN

Fine-grained PAT → https://github.com/settings/personal-access-tokens/new

- Repository access: only `morning`
- Permissions: **Actions: Read and write** (nothing else)
- Expiration: **No expiration** (or 1 year — the cron warns 14 days ahead via
  the `github-authentication-token-expiration` response header)

Rotate:

```bash
gh secret set GH_DISPATCH_TOKEN --repo camandaulung/morning
gh workflow run deploy-bot.yml --repo camandaulung/morning   # syncs it to the Worker
```

Incident 2026-10-13: the previous PAT expired after 90 days; dispatch got 401
and was only `console.error`'d, so runs drifted to GitHub's late schedule for
12 days unnoticed. The alert path above exists because of that.

## Chat

The Worker cannot run Claude Code, so it reacts 👀 and starts `chat.yml` with the message, the
chat history and likely related news. Claude Code (read-only tools + web, no shell) answers
with `bot/chat-prompt.md`; the workflow posts the answer to `POST /chat-reply` (with a key
signed for that chat), and the Worker sends it and stores the history. Messages and answers
never go into the public logs. Usage counts against the owner's Claude plan.
The history keeps what each sender is called (`bot/src/people.ts`, by their place in `ALLOWED_CHAT_IDS`); how to
address a specific person is written in the XƯNG HÔ section of `bot/chat-prompt.md`.

Claude answers with `.github/chat-schema.json`: `reply`, plus `image` when a picture is wanted
(drawn by a later step, paid by `OPENAI_API_KEY`) and `edit` when a change to this repo is
wanted (the Worker then does what `/sua` does; only `/duyet` makes it live).

Chat and `/sua` can use the skills of four public Anthropic plugins (design, product-management,
productivity, data), fetched at a fixed commit by `.github/get-plugins.sh`.

In a group the bot answers a whitelisted user only for: a command, an @mention, a reply to one
of its messages, "caman" / "cá mặn" anywhere, or "cá" used as a name, not as a fish
(`src/addressed.ts`). Voice messages in a group are only transcribed when they reply to the bot.

Hearing its name without an @mention needs privacy mode off: @BotFather → `/setprivacy` →
the bot → Disable, then remove the bot from the group and add it again.

## The butler

Caman's character and rules are in `bot/chat-prompt.md`. Besides `reply`, an answer may hold
`react`, `poll`, `note_add`/`note_remove` (notes that never expire) and `remind_add`/`remind_remove`.
The Worker stores them and a cron sends due reminders every minute, with Done and Snooze buttons.

Messages the two users send each other in the `/nhantin` group are kept one day
(`src/heard.ts`, KV `heard:<chat>:<message>`) and given to Claude when the bot is called. `/nghe`
turns that off and deletes them. Needs privacy mode off (see Chat).

## Several repos

`/repo` shows buttons to pick the repo for chat, `/sua` and `/duyet` (KV `repo:<chat>`, list in
`src/repos.ts`). Runs for this repo stay here. This repo's logs are public, so runs for any
other repo go to the private repo `caman`: its `run.yml` is a copy of `.github/caman-run.yml`
and calls the same workflows. Needs `GH_DISPATCH_TOKEN` to cover `caman`, and in `caman` the
secrets named in that file. Answers come back with a key signed for that chat (`src/reply-key.ts`).

## Where the digest goes

`/nhantin` stores the group id in KV (`digest_chat`). `notify-telegram.py` asks the Worker
for it (`GET /digest-chat`, protected by `TELEGRAM_WEBHOOK_SECRET`), so every run sends to
the group, whoever started it. If the Worker or the group is unreachable the run fails and
nothing is sent privately. With no group set, digests go to `ALLOWED_CHAT_IDS`.

## Editing the repo from Telegram

Both whitelisted users can change this repo, in a private chat or in a group with the bot.
Only the sender counts: the bot stays silent for anyone else in the group.

- `/sua đổi màu nút lưu sang xanh` → `edit.yml` runs Claude Code on a copy of `main`,
  runs the tests, pushes `edit/<code>` and replies with a summary and a diff link.
- `/sua #<code> chữ to hơn chút` → continues on that branch.
- `/duyet <code>` → merges into `main`, tests the result, pushes, redeploys the bot if
  `bot/` changed, deletes the branch.

Claude can only read and edit files: no shell, no secrets besides its own token, no push.
Changes under `.github/` are refused, and so is anything `secret-scan.sh` flags. The repo is public, so summaries and diffs are too:
never put private data in a request.

Needs `GH_DISPATCH_TOKEN` (below) and the repo secret `CLAUDE_CODE_OAUTH_TOKEN`
(`claude setup-token`, uses the owner's Claude plan).

## Auto-deploy on push

`.github/workflows/deploy-bot.yml` triggers wrangler deploy on push to `main` when `bot/**` files change. Set repo secrets:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `CF_KV_NAMESPACE_ID` — real STATE KV namespace id (injected into `wrangler.toml` placeholder at deploy time)
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `OPENAI_API_KEY`, `ALLOWED_CHAT_IDS` — synced to the Worker as `wrangler secret`
- `GH_DISPATCH_TOKEN` — optional, powers the cron → GitHub Actions dispatch above

## Local dev

```bash
cd bot
npx wrangler dev
```

Test via curl:
```bash
curl -X POST http://localhost:8787/webhook \
  -H "X-Telegram-Bot-Api-Secret-Token: <SECRET>" \
  -H "content-type: application/json" \
  -d '{"message":{"chat":{"id":111111111},"from":{"id":111111111},"text":"/start"}}'
```

## Cost (100 users hypothetical)

Actual (Anh + Anh Le): ~$0.20/mo, mostly OpenAI.

## Files

```
bot/
├── wrangler.toml          # Worker config + KV binding (placeholder id) + public env vars
├── package.json
├── tsconfig.json
├── README.md              # this file
├── chat-prompt.md         # who Caman is and how it answers (read by chat.yml)
└── src/
    ├── index.ts           # entry: webhook shell only (health check, secret verify, JSON parse)
    ├── router.ts           # handleUpdate: gate → rate limit → normalize msg → dispatch
    ├── telegram-types.ts   # Telegram Update/Message/Chat/Voice/PhotoSize types
    ├── types.ts            # Env + DigestData interfaces
    ├── access.ts           # whitelist gate
    ├── addressed.ts        # group: was the bot called?
    ├── env-guard.ts         # assertEnv() — validates required env/secrets at request start
    ├── cron-runner.ts        # scheduled() body: dispatch + 22h watchdog + Telegram alert to owner
    ├── dispatch.ts           # planDispatch() (weekly/monthly by VN date) + dispatchWorkflow() → issues[]; startRun() for chat and /sua
    ├── http.ts              # fetchWithTimeout / fetchJson — used by every external call
    ├── telegram.ts          # Telegram API wrapper (sendMessage/sendLongMessage)
    ├── digest.ts            # fetch cards/weekly/monthly from GH Pages
    ├── rag.ts               # RAG: extract top-k relevant items
    ├── memory.ts            # KV history + rate limit
    ├── commands.ts          # slash command handlers
    ├── guess-game.ts        # /doan: guess-the-number game, state in KV
    ├── handlers/
    │   ├── voice-handler.ts     # STT flow
    │   ├── command-router.ts    # slash command dispatch table, loads digest once
    │   └── chat-handler.ts      # context + history → chat.yml, and /chat-reply back
    └── llm/
        └── openai.ts      # whisper
```
