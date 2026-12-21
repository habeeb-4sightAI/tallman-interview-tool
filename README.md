# Tallman Discovery — interview tool (TLMN-SPEC-001 v1)

- `backend/` — FastAPI + MongoDB. Interview loop, OpenRouter calls (follow-up decision, speech-to-text), admin API.
- `frontend/` — React + TypeScript (Vite), shadcn/ui + rare-ui components, Vercel AI SDK `useChat` for the interview chat.

## Run locally

Needs `uv`, `pnpm`, and a MongoDB database: `MONGODB_URI` in `backend/.env` is the one the app uses (an Atlas address, or `mongodb://127.0.0.1:27017` for MongoDB on this machine).

1. `cp backend/.env.example backend/.env` and set `MONGODB_URI`, `OPENROUTER_API_KEY` and `ADMIN_KEY`.
2. Backend: `cd backend && uv run uvicorn app.main:app --reload --port 8000`
3. Frontend: `cd frontend && pnpm install && pnpm dev` → http://localhost:5173

Admin: http://localhost:5173/admin (sign in with `ADMIN_KEY`). Add people (name + email), then **Send invite**: the email has a one-time link to set a password. The server sends it itself through Microsoft Graph (`MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MAIL_FROM` in `.env`: for Microsoft 365 that blocks password sign-in) or SMTP (`SMTP_*`); with neither, **Open in my email app** opens the same email as a draft in your own email app. After that, people sign in at the app address with email + password (stays signed in 30 days). Forgotten password: **Reset password** in admin, then send the new link. Each person's ⋯ menu also has **Edit details** (name, role, email) and **Remove person**; each category's ⋯ menu has **Rename** and **Remove category**. Removing deletes the answers and recordings that go with it, after a typed confirmation.

Categories: load the categories and subcategories from Tallman's key attributes workbook (one tab per category, one row per subcategory: key attributes in ask order, "In interview tool?" Y/N, notes). Run it again whenever the sheet changes: names are matched, so ids and answers are kept; a filled cell replaces what is stored, an empty one leaves it; nothing is removed:

`cd backend && uv run --with openpyxl python load_categories.py "Tallman-Key-Attributes-by-Category.xlsx"`

On their home page a person taps a category to be interviewed on all of it, or opens its list (the count beside it) to pick one subcategory. A subcategory is a `categories` document with a `parent_id`, so it has its own interview, answers, summaries and story. Admin **Categories** edits each subcategory's name, key attributes and notes, adds and removes subcategories. The sheet's Y/N is stored (`interview`) but hides nothing yet.

Voice mode: in the interview, **Talk** (shown while the answer box is empty) opens a hands-free conversation. The interviewer speaks each question (the voice model and voice name in admin **Settings**, OpenRouter text-to-speech; the browser's own voice if that fails), listens, and sends the answer after a short pause. Speech is detected in the browser by the Silero VAD model (`frontend/public/vad/`, copied from `node_modules/@ricky0123/vad-web/dist/`; copy again after upgrading that package), so silence and background noise are never sent. Recordings are saved exactly as with the mic button. If it can't understand, or the connection drops, it says so out loud and asks again (those sentences are in **Settings** too).

One-process mode: `cd frontend && pnpm build`, then the backend also serves the app at http://localhost:8000.

## How the interviewer talks

Each message from the person goes to one model call (`ai.converse`) that works out what they meant: an answer, a refusal, "I don't know", a request to clarify or repeat, a question about the interview, small talk, or "let's stop". The model words one short spoken line; code keeps the question list, its exact wording, the follow-up limits and every saving rule (`interview._reply`). The model's instructions are the active version of the prompt in the `prompts` collection, edited in the admin **Prompt** screen. Each turn the model also sees what was said earlier in the same part (every sitting of it), newest first up to the **Earlier conversation the AI remembers** limit (4,000 words to start); older exchanges are left out, not summarized, and stay saved in full. Things said that are not answers are saved as asides and never counted. Only the answer to a main question has to be full (a short one gets one request for more); a short reply to a follow-up is fine, "that's all" moves on, and code never asks the same follow-up twice (`interview.same_question`). A subcategory with key attributes gets one more question per attribute after the category questions (the **A key attribute** setting; an attribute's answers follow it when it moves in the list, and a reworded one is asked again). In a category, once its questions are done, the interviewer asks "anything else?" (the **Anything else** settings): a new type or topic gets follow-ups as usual, then it asks again, until they say that's all, press **That's all**, or the **Rounds of "anything else?"** limit is reached. What they add is in the read-back; reopening a finished category starts there. Under their latest answer, while the next question waits, **Add more** lets them add to it, typed or dictated: the answer keeps what they sent first (`first_text`) and each piece added (`additions`, with its time and recordings), `answer_text` becomes the whole answer (so summaries, stories, read-back and export all use it), and the interviewer reads the whole answer again and puts the next question on the table again (the one that was waiting stays if the model fails or doesn't read it as an answer). Questions about the interview are answered from fixed sentences (the **Answers about the interview** settings), not by the model.

## What the admin can change (no rebuild)

Everything an admin may want to change lives in MongoDB. The code holds only the starting values, copied in on the first start; after that the database is the master, and editing the starting files changes nothing in a running install. Changes apply on the very next turn.

**Questions** screen. Part A sections and their questions (`questions.py` is only the starting set). The category module is the one fixed Part B section.

- **Sections** can be added, renamed, moved up or down, and removed once they hold no questions (removed ones included). A section with no active questions is hidden from interviewees and skipped when moving to the next part.
- **Add** a question to a Part A section, to every category, or to one single category. A category's own questions are asked after the shared ones. Adding a question to a part someone already finished shows that part as in progress again, and opening it asks just the new question.
- **Move** a question up or down to change the asking order. A category's own questions only move among themselves.
- **Edit** changes the wording or the flags. If anyone has already answered the question, or has it on screen right now, new wording becomes a new version and the earlier answers keep the wording they were given. If nobody has, the wording is simply replaced.
- **Remove** deletes a question nobody has been asked. A question with answers is kept with its answers (they stay in the export) and is just no longer asked; it can be put back with **Restore**.

**Summaries** screen. The AI writes one summary per person per category from everything they said there (asides left out), on demand; one marked out of date gets rewritten by the same button. **Ask the summaries** answers a question from the written summaries of one category or of all, saying whose summary each point comes from: the quick test of whether the summaries are enough for the assistant. Summaries live in the `summaries` collection and go when their person or category is removed. The same screen holds each category's **story**: one text written from everyone's answers plus the category's **research notes** (what its products are and do, kept on the category), in five sections: what it does, what customers call it, key and heavy-duty terms, how requests sound, and when it's not this category. Each section after the first is a list of short `- term | note` lines, so the screen draws them as name cards, a term table, request bubbles and lookalike rows, with the keywords as tags. Every line ends with where it came from: `[said]` (a team member said it), `[workbook]` (Tallman's own product data: the product types, or the workbook block of the research notes), `[web]` (a research-notes block marked as from public web pages, not yet checked by Tallman), `[notes]` (other research notes) or `[inferred]` (the AI's own reading, such as a request that never names the product). Research notes are made of blocks that each start with a line saying where they come from; when someone at Tallman checks a web block, they change its first line to say who and when. **Ask** answers every question twice, from the summaries and from the stories, side by side, both alongside every category's name and product types. Each answer starts with three lines the screen shows as fields (`admin.picked`): the category, the product type (subcategory) highlighted, and the customer's words that point there, marked in the question (only words really in it). `backend/load_research.py` fills every category's research notes from Tallman's placement workbook (products per type, the old catalog section, placement notes, and same or similar names in other categories), with no AI; run again after the workbook changes, and only its own block is replaced, so notes typed in the admin stay. Stories live in the `stories` collection; a story is marked out of date when anyone answers more or the notes change, and goes when its category or any person in it is removed.

**Prompt** screen. Four prompts, each with its own versions: the **Interviewer** (with an example of the message it receives each turn), the **Summary** prompt, the **Story** prompt (the five sections, a rule for each and worked examples) and the **Answering** prompt used under Summaries. The `prompts` collection is the prompt master: every save is a new version, only one is active, and old versions are never changed or deleted. Saving it empty goes back to the starting text in `ai.py` (as a new version). Each answer the model looked at records the prompt version it used (`prompt_version`, also in the export). The prompt only changes how the model reads answers and words its line; it cannot change the question list, the follow-up limits or the fixed answers about the interview.

**Settings** screen, in groups:

- **What the interviewer says**: the greetings and every fixed sentence (the detail nudge, after Skip or I don't know, repeat, clarify, goodbye, the read-back and done lines).
- **Answers about the interview**: the exact sentences said when someone asks how long it takes, who reads it, and so on.
- **Voice mode**: what is said when voice mode can't understand or loses the line, the nudge, and how long it waits before nudging.
- **Limits**: words for a full answer, follow-ups and side remarks per question, the length that is always an answer, and how much of the earlier conversation the AI remembers.
- **AI models**: the OpenRouter ids for the interviewer, the summaries, speech to text and the voice, and the voice name. `DECISION_MODEL`, `STT_MODEL`, `TTS_MODEL`, `TTS_VOICE` and `INVITE_SIGNATURE` in `.env` are only the starting values.
- **Invite email**: subject, body and signature. The body must keep `{setup_link}`.
- **Words the interviewer never says**: if the model's line contains one, the line is dropped.

Placeholders such as `{first_name}` or `{total}` are filled in by plain replacement, so a stray brace in an edited sentence is shown as typed and never breaks a turn.

What stays in code or `.env`, on purpose: secrets and connection settings (`.env`), because they must never show in the admin; the sign-in rules (`auth.py`), because a typo there could lock everyone out or weaken sign-in; the reply kinds and the JSON schema the model must answer in, the layout of the message it gets each turn and the guard against speech-to-text reading its vocabulary back, because the code depends on their exact shape; and the error messages and export columns, which other code and spreadsheets rely on.

## Collections

Master data, set up and edited by the admin:

- `reps`: the people interviewed, their invite link and sign-in details.
- `categories`: product categories, and their subcategories (with `parent_id`, `interview`, `key_attributes`, `notes`).
- `sections`: the Part A sections, their titles and order.
- `questions`: every question, one document per wording version, with its section, order, flags and whether it is asked.
- `prompts`: the interviewer prompt, one document per saved version; one is active.
- `settings`: the values saved in the Settings screen (only those that differ from the starting value).

Transaction data, written as people use the tool:

- `sessions`: one per sitting, with the question waiting on screen.
- `turns`: every question asked and what was said back, with the wording, versions and model used.
- `confirmations`: each read-back a person confirmed, with any edit they added.
- `audio.files` / `audio.chunks`: the voice recordings (GridFS).
- `auth_sessions`: who is signed in where; expired ones are removed by MongoDB.

Logs, shown on the admin **Activity** screen (`logbook.py`), in two tabs (Changes, AI calls), 25 records a page, filtered by who, what, worked or failed, and text (`GET /api/admin/logs/{changes|ai}`); the filters stay in the address:

- `audit`: every change anyone makes (every POST, PUT, PATCH and DELETE, and every data download): who (admin, a person, or not signed in), which endpoint, the result, how long it took, the JSON sent (passwords and keys hidden; answers are not copied, they are in `turns`) and what changed (`detail`, such as the name of what was removed, or the words added to an answer). Failures are also written to the server log, with the traceback when something broke.
- `usage`: every AI call: what it was for (interviewer, speech to text, voice, summary, story, ask), the model, tokens in and out, the cost OpenRouter reports, the time, and the error when it failed.

Both are kept forever; add a TTL index on `at` if the shared cluster runs short of space.

## Deploy

`.github/workflows/deploy.yml` (GitHub Actions). Every pull request runs the checks: `test_flow.py` against a throwaway MongoDB, and the frontend typecheck, lint and build. Every push to `main` runs them, then deploys to the live server (https://tallmaninterview.4sightai.com): it copies `backend/` and the built `frontend/dist/` over SSH into `~/tallman` (the server's `.env` and installed packages stay), runs `uv sync`, restarts the `tallman` user service and checks that the site answers with the new build. A failed check deploys nothing, and the app keeps running the old version until the new packages are in. **Actions → Test and deploy → Run workflow** deploys `main` again by hand.

One-time setup: a deploy key in the server's `~/.ssh/authorized_keys`, and two repository secrets (Settings → Secrets and variables → Actions): `VM_SSH_KEY`, that key's private half, and `VM_USER`, the login on the server. The server's host key is pinned in the workflow, so a deploy never talks to another machine.

## Check

`cd backend && uv run python test_flow.py` — runs the whole interview loop and admin API against a throwaway database on the local MongoDB (never the database in `.env`; no OpenRouter calls).

`cd backend && uv run python eval_conversation.py` — sends about 20 real sentences to the real model and checks each is understood correctly (small OpenRouter cost). It uses the starting prompt in `ai.py` and the starting settings, not the versions saved in the admin.
