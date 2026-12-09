"""Research notes for every category from Tallman's placement workbook (no AI, Tallman's own data).

    uv run --with openpyxl python load_research.py "../Tallman-Subcategory-Placement (1).xlsx"          # preview
    uv run --with openpyxl python load_research.py "../Tallman-Subcategory-Placement (1).xlsx" --save   # write

For each of the 33 categories: its product types with the catalog products in each and the old catalog
section each came from ("Product tree" sheet), the placement notes ("Placement" sheet), and the
same or similar product names filed under other categories (lookalikes). The text goes into the
category's research notes as one block that starts with MARKER: running again replaces only that
block, so notes typed in the admin stay. Uses MONGODB_URI / MONGODB_DB like the app.
"""

import asyncio
import os
import re
import sys

import openpyxl
from dotenv import load_dotenv
from pymongo import AsyncMongoClient

MARKER = "From Tallman's catalog workbook (product tree and placement), not from interviews:"
# Words too common to make two product names lookalikes.
COMMON = {"accessories", "accessory", "tools", "tool", "kit", "kits", "set", "sets", "and", "with", "for", "the",
          "standard", "heavy", "duty", "light", "gas", "powered", "battery", "hydraulic", "other", "misc", "parts"}


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def read(path: str) -> tuple[dict, dict]:
    """{category: [(type, source, [products])]}, {category: [(type, original, note)]}."""
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    tree: dict[str, list] = {}
    cat = None
    for name, pid, items, src in wb["Product tree"].iter_rows(min_row=4, values_only=True):
        name = norm(name)
        # A category row carries "N subcategories, M products"; a product can also start with a number.
        if (m := re.fullmatch(r"\d+\.\s*(.+)", name)) and "subcategor" in str(items or ""):
            cat = m.group(1)
            tree[cat] = []
        elif name and cat and not pid:
            tree[cat].append((name, norm(src), []))
        elif name and cat and pid and tree[cat]:
            if name not in tree[cat][-1][2]:
                tree[cat][-1][2].append(name)
    place: dict[str, list] = {}
    for _src, orig, sub, to, _basis, note in wb["Placement"].iter_rows(min_row=5, values_only=True):
        if to:
            place.setdefault(norm(to), []).append((norm(sub), norm(orig), norm(note)))
    return tree, place


def words(s: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z]+", s.lower()):
        w = w[:-1] if w.endswith("s") and len(w) > 3 else w
        if w not in COMMON and len(w) > 2:
            out.add(w)
    return out


def notes_for(cat: str, tree: dict, place: dict) -> str:
    lines = [MARKER, "", "Product types and the catalog products in each:"]
    for typ, src, products in tree.get(cat, []):
        # "Catalog: Rigging & Lifting" = the section it was under before the 33 categories.
        where = f" (old {src.split(':')[0].lower()} section: {src.split(':', 1)[1].strip()})" if ":" in src else ""
        lines.append(f"- {typ}{where}: {', '.join(products) if products else 'no products listed'}")

    useful = [(sub, note) for sub, _, note in place.get(cat, [])
              if note and not note.lower().startswith("no note from")]
    if useful:
        lines += ["", "Placement notes:"]
        lines += [f"- {sub}: {note}" for sub, note in useful]

    # Lookalikes: the same product name, or a type/product sharing this category's own key words, elsewhere.
    mine = {p for _, _, ps in tree.get(cat, []) for p in ps} | {t for t, _, _ in tree.get(cat, [])}
    key = words(cat)
    found = []
    for other, types in tree.items():
        if other == cat:
            continue
        for typ, _, products in types:
            for name in [typ] + products:
                if name in mine or (key and key & words(name)):
                    found.append(f"{name.lower()} ({other}, {typ.lower()})" if name != typ else f"{name.lower()} ({other})")
    if found:
        lines += ["", "Same or similar names filed under other categories:"]
        lines += [f"- {x}" for x in list(dict.fromkeys(found))[:15]]
    return "\n".join(lines)


def merged(existing: str, block: str) -> str:
    """Replace our earlier block; keep anything typed in the admin above it."""
    existing = (existing or "").strip()
    if MARKER in existing:
        existing = existing[: existing.index(MARKER)].strip()
    return f"{existing}\n\n{block}".strip() if existing else block


async def main(path: str, save: bool) -> None:
    load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
    tree, place = read(path)
    db = AsyncMongoClient(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"))[
        os.environ.get("MONGODB_DB", "tallman_discovery")]
    cats = {c["name"].lower(): c for c in await db.categories.find().to_list()}
    missing = [n for n in tree if n.lower() not in cats]
    for name in tree:
        c = cats.get(name.lower())
        if not c:
            continue
        text = merged(c.get("research", ""), notes_for(name, tree, place))
        if save:
            await db.categories.update_one({"_id": c["_id"]}, {"$set": {"research": text}})
        print(f"{name}: {len(text)} characters{' (kept notes above)' if text.index(MARKER) else ''}")
    print(("saved" if save else "preview only, nothing saved") + (f"; not in the database: {missing}" if missing else ""))


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], "--save" in sys.argv))
