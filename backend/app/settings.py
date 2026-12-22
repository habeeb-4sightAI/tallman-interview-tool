"""Everything an admin may change without a rebuild: sentences, limits, model ids, the invite email.

Code keeps only the starting values below. A value saved in the admin Settings screen is stored in
the `settings` collection as {_id: key, value, updated_at} and wins. Nothing is cached, so a saved
change applies on the next turn. Read them once per request with `load()` and pass the dict down.
"""

import os
import re

from . import db as D

NAMES = ["{first_name}", "{title}"]

GROUPS = [
    {"id": "say", "title": "What the interviewer says",
     "note": "Fixed sentences. The AI words its own reflections and follow-ups; these cover everything else.", "fields": [
         {"key": "say.greeting_category", "label": "Greeting in a category", "type": "text", "placeholders": NAMES,
          "hint": "Shown at the top of a category sitting. {title} is the category name; for a subcategory, it "
                  "names both, as in “Carabiners in Fall Protection”.",
          "default": "Hi {first_name}. Let’s talk about {title}."},
         {"key": "say.greeting_general", "label": "Greeting in a general section", "type": "text", "placeholders": NAMES,
          "hint": "Shown at the top of a general interview section. {title} is the section title, starting lowercase.",
          "default": "Hi {first_name}. This part is about {title}."},
         {"key": "say.more_detail", "label": "Ask for more detail", "type": "text",
          "hint": "Asked after a short answer when the AI has no follow-up of its own, or is unavailable.",
          "default": "Can you add more detail? The more detailed, the more useful this is for us."},
         {"key": "say.skip_button", "label": "After the Skip button", "type": "text",
          "hint": "Said before the next question.", "default": "No problem."},
         {"key": "say.dont_know_button", "label": "After the I don’t know button", "type": "text",
          "hint": "Said before the next question.", "default": "That's fine."},
         {"key": "say.decline", "label": "When they’d rather not answer", "type": "text",
          "hint": "Used when the AI has no line of its own.", "default": "No problem, we'll skip that one."},
         {"key": "say.dont_know", "label": "When they say they don’t know", "type": "text",
          "hint": "Used when the AI has no line of its own.", "default": "That's fine."},
         {"key": "say.repeat", "label": "Repeat", "type": "text",
          "hint": "Said before the question when they ask to hear it again.", "default": "Sure."},
         {"key": "say.clarify", "label": "Clarify", "type": "text",
          "hint": "Said when they ask what a question means and the AI has no explanation of its own.",
          "default": "I mean how it goes for you, in your own words."},
         {"key": "say.off_topic", "label": "Back to the question", "type": "text",
          "hint": "Said after small talk when the AI has no line of its own.", "default": "Okay, back to it."},
         {"key": "say.leave_it", "label": "Moving on", "type": "text",
          "hint": "Said when a question keeps getting side remarks instead of an answer and the interview moves on.",
          "default": "Let's leave that one for now."},
         {"key": "say.bye", "label": "Goodbye", "type": "text",
          "hint": "Said when they want to stop for now.", "default": "Sure. Everything is saved. Come back any time."},
         {"key": "say.key_attribute", "label": "A key attribute", "type": "text",
          "placeholders": ["{category}", "{attribute}"],
          "hint": "Asked once per key attribute of a subcategory (from the key attributes sheet), after the category "
                  "questions. {category} is the subcategory name, {attribute} one key attribute as written in the sheet.",
          "default": "For {category}, one thing you pin down with the customer is “{attribute}”. Why does it matter, "
                     "what are the usual answers, and what goes wrong when it’s missed?"},
         {"key": "say.anything_else", "label": "Anything else, before the read-back", "type": "text",
          "placeholders": ["{category}"],
          "hint": "Asked in a category once its questions are done. Whatever they bring up gets follow-ups as usual. "
                  "{category} is the category name.",
          "default": "Before we finish: is there anything else about {category} you’d like to add? Another type, "
                     "a topic we haven’t covered, anything you think matters."},
         {"key": "say.anything_else_again", "label": "Anything else, asked again", "type": "text",
          "placeholders": ["{category}"],
          "hint": "Asked after they talked about something new, until they say that’s all.",
          "default": "Anything else about {category}? Another type or topic?"},
         {"key": "say.readback", "label": "Before the read-back", "type": "text",
          "hint": "Said above their answers at the end of a part.", "default": "Here is what you told me. Did I get that right?"},
         {"key": "say.done", "label": "Part finished", "type": "text",
          "hint": "Said when a part is confirmed, or had nothing to read back.",
          "default": "That's everything for this part. Thank you."},
     ]},
    {"id": "facts", "title": "Answers about the interview",
     "note": "When someone asks about the interview itself, the AI picks which of these fits and this exact sentence is said.",
     "fields": [
         {"key": "fact.how_long", "label": "How long it takes", "type": "text", "placeholders": ["{total}", "{n}"],
          "hint": "{total} is the number of questions in this part, {n} the one they are on.",
          "default": "This part has {total} questions and you're on number {n}."},
         {"key": "fact.how_long_category", "label": "How long a category takes", "type": "text",
          "hint": "Added after “How long it takes” in a category.", "default": "A category usually takes 10 to 15 minutes."},
         {"key": "fact.who_reads", "label": "Who reads the answers", "type": "text", "hint": "",
          "default": "Your answers are read by the project team."},
         {"key": "fact.is_saved", "label": "Is it saved", "type": "text", "hint": "", "default": "Everything is saved as you go."},
         {"key": "fact.can_stop", "label": "Can I stop", "type": "text", "hint": "",
          "default": "You can stop any time and pick up later where you left off."},
         {"key": "fact.can_skip", "label": "Can I skip", "type": "text", "hint": "", "default": "You can skip any question."},
         {"key": "fact.why", "label": "Why we ask", "type": "text", "hint": "",
          "default": "We're learning how the team helps customers, from the first message to the closed deal, in your own words."},
         {"key": "fact.names_prices", "label": "Names and prices", "type": "text", "hint": "",
          "default": "Please leave out customer names and prices."},
         {"key": "fact.fix_later", "label": "Changing an earlier answer", "type": "text", "hint": "",
          "default": "You can fix or add anything when I read your answers back at the end of this part."},
         {"key": "fact.unknown", "label": "Anything else", "type": "text",
          "hint": "Said when none of the others fits.", "default": "I don't have that detail. The project team can tell you."},
     ]},
    {"id": "voice", "title": "Voice mode", "note": "Spoken when something goes wrong or goes quiet in voice mode.", "fields": [
        {"key": "voice.sorry_unclear", "label": "Didn’t understand", "type": "lines",
         "hint": "One sentence per line; one is picked each time.",
         "default": "Sorry, I couldn’t quite understand that. Could you please say it again?\n"
                    "Sorry, I didn’t catch that. Could you repeat it?"},
        {"key": "voice.sorry_connection", "label": "Connection dropped", "type": "text", "hint": "",
         "default": "Sorry, I lost the connection for a moment and missed that. Could you say it again?"},
        {"key": "voice.sorry_server", "label": "Something went wrong", "type": "text", "hint": "",
         "default": "Sorry, something went wrong on my side. Give me a second."},
        {"key": "voice.give_up", "label": "Giving up for now", "type": "text",
         "hint": "Said after several failed tries in a row.",
         "default": "I’m having trouble connecting right now. Tap try again when you’re ready, or type your answer instead."},
        {"key": "voice.nudge", "label": "Gentle nudge", "type": "text", "hint": "Said when nobody has spoken for a while.",
         "default": "Take your time. Whenever you’re ready, just start talking."},
        {"key": "voice.nudge_seconds", "label": "Seconds before the nudge", "type": "number", "min": 10, "max": 300,
         "hint": "", "default": 30},
        {"key": "voice.end_of_part", "label": "End of a part", "type": "text", "hint": "Said before the read-back.",
         "default": "That’s every question in this part. Have a look at what you told me, and confirm it’s right."},
    ]},
    {"id": "limits", "title": "Limits", "note": "", "fields": [
        {"key": "limit.thin_words", "label": "Words for a full answer", "type": "number", "min": 0, "max": 100,
         "hint": "Shorter answers get one request for more detail. 0 turns this off.", "default": 15},
        {"key": "limit.follow_ups", "label": "Follow-ups per question", "type": "number", "min": 0, "max": 5,
         "hint": "The most follow-up questions the AI may ask on one question.", "default": 2},
        {"key": "limit.asides", "label": "Side remarks per question", "type": "number", "min": 0, "max": 5,
         "hint": "Questions back, small talk and the like before the interview moves on.", "default": 2},
        {"key": "limit.long_words", "label": "Words that are always an answer", "type": "number", "min": 5, "max": 200,
         "hint": "Anything longer is saved as an answer, whatever the AI calls it.", "default": 25},
        {"key": "limit.more_rounds", "label": "Rounds of “anything else?”", "type": "number", "min": 0, "max": 10,
         "hint": "In a category, the most times the interviewer asks for anything else before the read-back. "
                 "0 turns it off.", "default": 5},
        {"key": "limit.memory_words", "label": "Earlier conversation the AI remembers", "type": "number", "min": 0, "max": 20000,
         "hint": "In words. Each turn the AI sees this part of the interview up to this many words, newest first; "
                 "older words are left out, never lost. 0 turns its memory off.", "default": 4000},
    ]},
    {"id": "models", "title": "AI models",
     "note": "OpenRouter model ids. With a wrong id the interviewer falls back to plain questions and voice stops working, "
             "so change one at a time and try it. Once the server has Azure AI Foundry set up (AZURE_FOUNDRY_* in its "
             ".env), the interviewer, summaries, stories and Ask use its Claude deployment instead and these two ids "
             "are not used; speech to text and voice stay on OpenRouter.", "fields": [
         {"key": "model.interviewer", "label": "Interviewer", "type": "text", "env": "DECISION_MODEL",
          "hint": "Reads each answer and words the reply. Needs JSON schema output.", "default": "anthropic/claude-haiku-5.5"},
         {"key": "model.summary", "label": "Summaries", "type": "text",
          "hint": "Writes each person’s summary and each category’s story, and answers questions from them.",
          "default": "anthropic/claude-sonnet-5.5"},
         {"key": "model.speech_to_text", "label": "Speech to text", "type": "text", "env": "STT_MODEL",
          "hint": "Turns recordings into text.", "default": "openai/gpt-4o-transcribe"},
         {"key": "model.voice", "label": "Voice", "type": "text", "env": "TTS_MODEL",
          "hint": "Speaks the questions in voice mode.", "default": "elevenlabs/eleven-flash-v2.5"},
         {"key": "model.voice_name", "label": "Voice name", "type": "text", "env": "TTS_VOICE",
          "hint": "Which voice of that model.", "default": "sarah"},
     ]},
    {"id": "invite", "title": "Invite email", "note": "", "fields": [
        {"key": "invite.subject", "label": "Invite email subject", "type": "text", "hint": "",
         "default": "Your Tallman discovery interview"},
        {"key": "invite.body", "label": "Invite email body", "type": "long",
         "placeholders": ["{first_name}", "{setup_link}", "{app_url}", "{signature}"], "required": ["{setup_link}"],
         "hint": "{setup_link} is the one-time link to set a password, {app_url} where to sign in afterwards.",
         "default": """Hi {first_name},

We're learning how the team helps customers, from the first message to the closed deal, in your own words. This short interview asks how you work. You can type or speak your answers.

1. Set your password (this link works once):
{setup_link}

2. After that, sign in any time at:
{app_url}
with your email and password.

- Answer as much as you like. Everything saves as you go, and you can stop and come back whenever you want.
- Skip anything you don't want to answer.
- Please don't include customer names or prices.

Thanks,
{signature}
"""},
        {"key": "invite.signature", "label": "Invite email signature", "type": "text", "env": "INVITE_SIGNATURE",
         "hint": "The sign-off at the end of the email.", "default": "The Tallman discovery team"},
    ]},
    {"id": "guard", "title": "Words the interviewer never says",
     "note": "If the AI’s line contains one of these, the line is dropped and a plain one is used.", "fields": [
         {"key": "guard.praise", "label": "Never-say words", "type": "lines", "hint": "One word or phrase per line.",
          "default": "great\nawesome\nexcellent\nperfect\namazing\nwonderful\ninteresting\ngood point\ngood answer\nnice\n"
                     "love that\nthanks for sharing\nthank you\ngood\nthanks\nhelpful"},
     ]},
]

FIELDS = {f["key"]: f for g in GROUPS for f in g["fields"]}
CAP = {"text": 2000, "lines": 2000, "long": 6000}


def default(key: str) -> str | int:
    f = FIELDS[key]
    return (f.get("env") and os.environ.get(f["env"])) or f["default"]


def fill(text: str, **values) -> str:
    """Plain replace on known names: a stray brace in an edited sentence can't break a turn."""
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


async def load() -> dict:
    """Every setting's current value, from one query."""
    saved = {d["_id"]: d["value"] async for d in D.db.settings.find({"_id": {"$in": list(FIELDS)}})}
    return {k: saved.get(k, default(k)) for k in FIELDS}


async def admin_view() -> dict:
    saved = {d["_id"]: d["value"] async for d in D.db.settings.find({"_id": {"$in": list(FIELDS)}})}
    groups = []
    for g in GROUPS:
        fields = []
        for f in g["fields"]:
            out = {"key": f["key"], "label": f["label"], "hint": f["hint"], "type": f["type"],
                   "value": saved.get(f["key"], default(f["key"])), "default": default(f["key"]), "custom": f["key"] in saved}
            if f["type"] == "number":
                out |= {"min": f["min"], "max": f["max"]}
            if f.get("placeholders"):
                out["placeholders"] = f["placeholders"]
            fields.append(out)
        groups.append({"id": g["id"], "title": g["title"], "note": g["note"], "fields": fields})
    return {"groups": groups}


def _clean(f: dict, v) -> tuple[str | int | None, str | None]:
    """(cleaned value, None) or (None, the problem in one sentence)."""
    name = f"“{f['label']}”"
    if f["type"] == "number":
        if isinstance(v, str) and re.fullmatch(r"\s*-?\d+\s*", v):
            v = int(v)
        if isinstance(v, float) and v.is_integer():
            v = int(v)
        if isinstance(v, bool) or not isinstance(v, int):
            return None, f"{name} must be a whole number"
        if not f["min"] <= v <= f["max"]:
            return None, f"{name} must be between {f['min']} and {f['max']}"
        return v, None
    if not isinstance(v, str):
        return None, f"{name} must be text"
    v = "\n".join(x.strip() for x in v.splitlines() if x.strip()) if f["type"] == "lines" else v.strip()
    if not v:
        return None, f"{name} needs at least one line" if f["type"] == "lines" else f"{name} can’t be empty"
    if len(v) > CAP[f["type"]]:
        return None, f"{name} is too long (at most {CAP[f['type']]} characters)"
    for p in f.get("required", []):
        if p not in v:
            return None, f"{name} must keep {p}"
    return v, None


async def save(values: dict) -> str | None:
    """Saves only the keys sent, all or nothing. Returns None when saved, else the first problem."""
    clean = {}
    for k, v in values.items():
        if k not in FIELDS:
            return f"Unknown setting: {k}"
        clean[k], err = _clean(FIELDS[k], v)
        if err:
            return err
    for k, v in clean.items():
        if v == _clean(FIELDS[k], default(k))[0]:  # the starting value: no override
            await D.db.settings.delete_one({"_id": k})
        else:
            await D.db.settings.update_one({"_id": k}, {"$set": {"value": v, "updated_at": D.now()}}, upsert=True)
    return None
