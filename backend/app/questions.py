"""The starting Part A sections and question bank, as written in TLMN-SPEC-001 §5.

Seeded into MongoDB once, on the first start with an empty `sections` / `questions` collection.
After that the database is the master: sections and questions are managed in the admin
Questions screen, and editing this file changes nothing in a running install.
"""

# Part A. Part B is the category module, section "C": fixed in code, not stored.
SECTIONS = [
    {"id": "G1", "part": "A", "title": "About you"},
    {"id": "G2", "part": "A", "title": "How customers reach you and what they ask first"},
    {"id": "G3", "part": "A", "title": "Working out what the customer needs"},
    {"id": "G4", "part": "A", "title": "Finding the product"},
    {"id": "G5", "part": "A", "title": "What you tell and send the customer"},
    {"id": "G6", "part": "A", "title": "What the customer asks back"},
    {"id": "G7", "part": "A", "title": "Closing the deal"},
    {"id": "G8", "part": "A", "title": "When things go wrong"},
    {"id": "G9", "part": "A", "title": "How you know what you know"},
    {"id": "G10", "part": "A", "title": "Wrap-up"},
]

G = {
    "G1": [
        "What is your name and role at Tallman?",
        "How long have you been at Tallman, and how long in this industry?",
        "What kinds of customers do you deal with most?",
        "Which product areas do you know best?",
        "Walk me through a normal day when you are helping customers.",
    ],
    "G2": [
        "How do customers usually reach you, and roughly how does that split between channels?",
        "When a customer first reaches out, what do they usually say or ask? Give me the real wording as closely as you can.",
        "How much of the time does the customer already know exactly what they need?",
        "How much of the time do they not know what they need?",
        "What do repeat customers do differently from new ones?",
    ],
    "G3": [
        "What is the first thing you try to find out, and why that first?",
        "What do you ask next, and after that? Put them in the order you actually ask.",
        "What do you want to know about the job itself before you pick a product?",
        "What answer from the customer lets you stop asking and go find the product?",
        "What do you do when the customer cannot answer your question?",
        "How do you know when you have understood what they really need, and not only what they said?",
    ],
    "G4": [
        "When you know what the customer needs, what do you do first to find the product?",
        "Where do you look, in order? Tell me every place (systems, documents, people, websites, anything).",
        "How much of it do you just know from memory?",
        "How long does it usually take, and what makes it take longer?",
        "What do you do when you cannot find an exact match?",
        "How do you check that the product you found is the right one?",
    ],
    "G5": [
        "Once you have a product in mind, what do you do next with the customer?",
        "What information do you send to confirm it is the right one?",
        "In what form do you send it, and why that form?",
        "How do you decide how much detail to send?",
        "What do you leave out on purpose?",
    ],
    "G6": [
        "After you send your answer, what do customers ask you next?",
        "What questions do you get that you did not expect?",
        "Which questions do you get again and again?",
        "What do you do when you do not know the answer to what they ask back?",
    ],
    "G7": [
        "What makes a customer say yes?",
        "What makes them hesitate or say no?",
        "What do you do when they hesitate?",
        "How do you handle it when the product is not available or not in stock?",
        "What happens after they say yes, until the order is done?",
    ],
    "G8": [
        "Tell me about the last time a customer got the wrong item. What happened?",
        "What question or check would have caught it?",
        "What mistakes happen most often, and why?",
        "Tell me about a time a manufacturer said something about a product that turned out to be wrong.",
        "What do you do differently now because of mistakes like these?",
    ],
    "G9": [
        "How did you learn what you know about products?",
        "What written or saved material do you rely on (your own notes, binders, sheets, anything)?",
        "When you are unsure, who do you ask, and what do you ask them?",
        "What do you know that is not written down anywhere?",
        "What would be hardest for a new person to learn, and why?",
    ],
    "G10": [
        "What should we have asked you that we did not?",
        "Who else at Tallman knows this well and should we talk to?",
        "Anything else you want to tell us about how you help customers?",
    ],
}

C = [
    # v2: wording from the Tallman UI screens (v1 was "Think of the last customer who asked about {category}...").
    "Think of a recent customer who needed something from this category. What did they say to you first, and what did they need it for?",
    "What did you ask them back first, and why that one?",
    "What did you ask after that? Give me the full order you usually follow for this category.",
    "What are the most important things you must know before you can pick the right product in this category?",
    "What do customers get wrong or misunderstand about this category?",
    "Where do you look, step by step, to find the right product in this category?",
    "What do you send the customer to confirm, and what do they ask back?",
    "What goes wrong most often in this category, and what would prevent it?",
    "What does a new person need to know about this category that is not written down?",
    "Give me up to three questions a customer might ask about this category. For each one, tell me what you would ask back and what you would finally offer.",
]

# The version each question is seeded with (C1 was reworded before the first install).
VERSION = {"C1": 2}

# Name / yes-no style answers: no thin-answer nudge.
SHORT_OK = {"G1.1", "G1.2", "G10.2"}

QUESTIONS = [
    {"id": f"{sec}.{i + 1}", "section": sec, "order": i + 1, "text": t, "version": VERSION.get(f"{sec}.{i + 1}", 1),
     "short_ok": f"{sec}.{i + 1}" in SHORT_OK, "optional": False}
    for sec, texts in G.items() for i, t in enumerate(texts)
] + [
    {"id": f"C{i + 1}", "section": "C", "order": i + 1, "text": t, "version": VERSION.get(f"C{i + 1}", 1),
     "short_ok": False, "optional": i == 9}
    for i, t in enumerate(C)
]

